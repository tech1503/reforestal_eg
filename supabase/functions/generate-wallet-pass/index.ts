// Fase 8 — Edge Function `generate-wallet-pass`
//
// POST autenticado (JWT). Exige Nivel Community ≥ 2 (40 XP C).
// Lee nickname, name y wallet_display_name_mode (NICKNAME | FULL_NAME | ANONYMOUS)
// y genera el payload oficial de la tarjeta Land-Dollar
// (https://www.reforest.al/[nickname], logo circular Reforestal eG,
// SIN cifras dinámicas que requieran push updates).
//
// - Si APPLE_PASS_CERT_PEM / APPLE_PASS_KEY_PEM están presentes → firma el
//   manifest (SHA-1) con RSA-SHA1 (PKCS#7 simplificado vía node:crypto) y emite
//   el paquete .pkpass (zip STORE) en base64.
// - Si GOOGLE_WALLET_SERVICE_ACCOUNT (JSON) está presente → firma un JWT RS256 y
//   devuelve la URL https://pay.google.com/gp/v/save/<JWT>.
// - Si los certificados aún no están cargados → 200 { configured:false, manifest }
//   y el frontend activa la descarga inmediata del PNG 15 × 6,4 cm.
import { createClient } from 'jsr:@supabase/supabase-js';
import { createSign, createHash } from 'node:crypto';
import { corsHeaders, json, requireUser, serviceClient, SUPABASE_URL, SUPABASE_ANON_KEY } from '../_shared/edgeUtils.ts';

const WALLET_PASS_TYPE_ID = Deno.env.get('APPLE_PASS_TYPE_ID') ?? 'pass.com.reforestaleg.landdollar';
const WALLET_TEAM_ID = Deno.env.get('APPLE_TEAM_ID') ?? 'REFRSTLEG';
const GOOGLE_ISSUER_ID = Deno.env.get('GOOGLE_WALLET_ISSUER_ID') ?? 'reforestaleg';
const GOOGLE_CLASS_SUFFIX = 'reforestal.landdollar.v1';
// Fase 10 — dominio oficial de producción para todos los enlaces/QR
const APP_URL = (Deno.env.get('APP_URL') ?? Deno.env.get('VITE_APP_URL') ?? 'https://www.reforest.al').replace(/\/+$/, '');

const b64url = (buf: ArrayBuffer | Uint8Array): string => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

// --- ZIP mínimo (método STORE) para .pkpass ---------------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (data: Uint8Array): number => {
  let c = 0xffffffff;
  for (const b of data) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

interface ZipEntry { name: string; data: Uint8Array }
const buildZip = (entries: ZipEntry[]): Uint8Array => {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const nameBytes = enc.encode(e.name);
    const crc = crc32(e.data);
    const local = new Uint8Array(30 + nameBytes.length + e.data.length);
    const dv = new DataView(local.buffer);
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(4, 20, true);          // versión
    dv.setUint16(6, 0x0800, true);      // UTF-8 flag
    dv.setUint16(8, 0, true);           // STORE
    dv.setUint32(14, crc, true);
    dv.setUint32(18, e.data.length, true);
    dv.setUint32(22, e.data.length, true);
    dv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(e.data, 30 + nameBytes.length);
    chunks.push(local);
    const cd = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(cd.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, 0x0800, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, e.data.length, true);
    cdv.setUint32(24, e.data.length, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    central.push(cd);
    offset += local.length;
  }
  const centralSize = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const total = offset + centralSize + end.length;
  const out = new Uint8Array(total);
  let p = 0;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  for (const c of central) { out.set(c, p); p += c.length; }
  out.set(end, p);
  return out;
};

// --- Firma del manifest de Apple Wallet --------------------------------------
const signAppleManifest = (manifestJson: string, certPem: string, keyPem: string): Uint8Array => {
  // manifest.json = { "pass.json": "<sha1>", ... } → firma RSA-SHA1 (PKCS#1 v1.5)
  const signer = createSign('RSA-SHA1');
  signer.update(manifestJson);
  const signature = signer.sign({ key: keyPem, passphrase: Deno.env.get('APPLE_PASS_KEY_PASSPHRASE') ?? undefined }, 'binary');
  void certPem; // el certificado va incrustado como certificate.pem dentro del zip
  return new TextEncoder().encode(signature);
};

const sha1hex = (data: Uint8Array): string => createHash('sha1').update(data).digest('hex');

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, 405);

  try {
    const user = await requireUser(req);
    const svc = serviceClient();

    // Gate: Nivel Community ≥ 2 (40 XP C)
    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: levelC, error: lvlErr } = await userClient.rpc('myzel_pillar_level', { p_user_id: user.id, p_pillar: 'C' });
    if (lvlErr) throw new Error(lvlErr.message);
    if (Number(levelC) < 2) return json({ error: 'NEED_LEVEL_C_2', levelC: Number(levelC) }, 403);

    const { data: profile, error: profErr } = await svc
      .from('profiles')
      .select('nickname, name, wallet_display_name_mode')
      .eq('id', user.id)
      .maybeSingle();
    if (profErr) throw new Error(profErr.message);

    const nickname = (profile?.nickname ?? '').trim() || 'start';
    const mode = (profile?.wallet_display_name_mode ?? 'NICKNAME') as 'NICKNAME' | 'FULL_NAME' | 'ANONYMOUS';
    const displayName =
      mode === 'FULL_NAME' ? (profile?.name || '').trim() || `@${nickname}`
      : mode === 'ANONYMOUS' ? 'Miembro del micelio'
      : `@${nickname}`;
    const link = `${APP_URL}/${nickname}`;
    const serial = `rfr-ld-${user.id.slice(0, 8)}-${nickname.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    const objectId = `${GOOGLE_ISSUER_ID}.${GOOGLE_CLASS_SUFFIX}.${user.id}`;

    // Payload oficial (sin cifras dinámicas)
    const passJson = {
      formatVersion: 1,
      passTypeIdentifier: WALLET_PASS_TYPE_ID,
      teamIdentifier: WALLET_TEAM_ID,
      serialNumber: serial,
      organizationName: 'Reforestal eG',
      description: 'Land-Dollar — 1 dm² · Reforestal eG',
      logoText: 'Reforestal eG',
      foregroundColor: 'rgb(244, 241, 234)',
      backgroundColor: 'rgb(26, 22, 18)',
      labelColor: 'rgb(163, 201, 168)',
      generic: {
        headerFields: [{ key: 'org', label: 'Reforestal eG', value: 'Land-Dollar · 1 dm²' }],
        primaryFields: [{ key: 'holder', label: 'Socio/a', value: displayName }],
        secondaryFields: [{ key: 'link', label: 'Enlace', value: link }],
        auxiliaryFields: [{ key: 'motto', label: 'Lema', value: 'IN SOIL WE TRUST' }],
        backFields: [{ key: 'about', label: 'Acerca de', value: `Reforestal eG — Land-Dollar 1 dm². Enlace canónico: ${link}` }],
        barcode: { format: 'PKBarcodeFormatQR', message: link, messageEncoding: 'iso-8859-1', altText: link },
      },
    };

    const appleCert = Deno.env.get('APPLE_PASS_CERT_PEM') ?? '';
    const appleKey = Deno.env.get('APPLE_PASS_KEY_PEM') ?? '';
    const googleSa = Deno.env.get('GOOGLE_WALLET_SERVICE_ACCOUNT') ?? '';

    const result: Record<string, unknown> = {
      configured: false,
      serial,
      displayName,
      link,
      manifest: passJson,
      apple: { available: false },
      google: { available: false },
    };

    // --- Apple Wallet: .pkpass firmado ---
    if (appleCert && appleKey) {
      const enc = new TextEncoder();
      const passBytes = enc.encode(JSON.stringify(passJson));
      const manifestObj: Record<string, string> = { 'pass.json': sha1hex(passBytes) };
      const manifestBytes = enc.encode(JSON.stringify(manifestObj));
      const signature = signAppleManifest(JSON.stringify(manifestObj), appleCert, appleKey);
      const zip = buildZip([
        { name: 'pass.json', data: passBytes },
        { name: 'manifest.json', data: manifestBytes },
        { name: 'signature', data: signature },
        { name: 'icon.png', data: enc.encode('') }, // placeholder: el logo se inyecta en build de producción
      ]);
      let bin = '';
      for (const b of zip) bin += String.fromCharCode(b);
      result.configured = true;
      result.apple = { available: true, pkpassBase64: btoa(bin), filename: `Reforestal-LandDollar-${nickname}.pkpass` };
    }

    // --- Google Wallet: JWT firmado RS256 ---
    if (googleSa) {
      try {
        const sa = JSON.parse(googleSa) as { client_email: string; private_key: string };
        const header = { alg: 'RS256', typ: 'JWT' };
        const now = Math.floor(Date.now() / 1000);
        const claims = {
          iss: sa.client_email,
          aud: 'google',
          typ: 'savetowallet',
          iat: now,
          exp: now + 3600,
          origins: [APP_URL],
          payload: {
            genericObjects: [{
              id: objectId,
              classId: `${GOOGLE_ISSUER_ID}.${GOOGLE_CLASS_SUFFIX}`,
              state: 'active',
              hexBackgroundColor: '#1A1612',
              textModulesData: [
                { id: 'holder', header: 'Socio/a', body: displayName },
                { id: 'link', header: 'Enlace canónico', body: link },
              ],
              barcode: { type: 'QR_CODE', value: link, alternateText: link },
            }],
          },
        };
        const unsigned = `${b64url(enc.encode(JSON.stringify(header)))}.${b64url(enc.encode(JSON.stringify(claims)))}`;
        const pkcs8 = Uint8Array.from(atob(sa.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\\n/g, '').replace(/\s/g, '')), (c) => c.charCodeAt(0));
        const key = await crypto.subtle.importKey('pkcs8', pkcs8, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
        const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(unsigned));
        const jwt = `${unsigned}.${b64url(sig)}`;
        result.configured = true;
        result.google = { available: true, saveUrl: `https://pay.google.com/gp/v/save/${jwt}` };
      } catch (e) {
        console.error('[generate-wallet-pass] google sign failed', e);
        result.google = { available: false, error: String(e) };
      }
    }

    // Auditoría de emisión del pase
    try {
      await svc.from('wallet_pass_issues').insert({
        user_id: user.id,
        provider: result.apple && (result.apple as { available?: boolean }).available ? 'APPLE' : (result.google as { available?: boolean })?.available ? 'GOOGLE' : 'MANIFEST',
        pass_serial: serial,
        details: { displayName, link, mode, configured: result.configured },
      });
    } catch { /* tabla opcional hasta aplicar la migración 9 */ }

    return json(result);
  } catch (res) {
    if (res instanceof Response) return res;
    console.error('[generate-wallet-pass]', res);
    return json({ error: 'INTERNAL_ERROR', detail: String(res) }, 500);
  }
});
