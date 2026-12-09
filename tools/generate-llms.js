#!/usr/bin/env node

import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

const SITE_URL = 'https://www.reforest.al/';

// EA3 — SEO evergreen por idioma (Pastaza / chakra amazónica / alianza terra utopia e.V. en minúsculas)
const SEO_LANGS = {
  es: {
    title: 'Reforestal | Regeneración Amazónica y Chakra en Pastaza',
    description: 'Comunidad abierta de regeneración amazónica junto a las comunidades de Pastaza, Ecuador, en alianza con terra utopia e.V. Biodiversidad viva y agroforestería.',
    og_title: 'Reforestal · Biodiversidad y comunidad viva en la Amazonía ecuatoriana',
    og_description: 'Súmate a nuestra comunidad abierta. Descubre el modelo ancestral de la chakra amazónica en Pastaza y colabora con la protección real del bosque junto a terra utopia e.V.',
    keywords: 'regeneración amazónica, Pastaza Ecuador, chakra amazónica, agroforestería regenerativa, biodiversidad nativa, cacao fino de aroma, conservación bosque tropical, terra utopia',
  },
  de: {
    title: 'Reforestal | Amazonas-Regeneration & Agroforst in Ecuador',
    description: 'Offene Community für Amazonas-Regeneration mit den Gemeinden in Pastaza, Ecuador, in Partnerschaft mit terra utopia e.V. Lebendige Biodiversität & Agroforst.',
    og_title: 'Reforestal · Lebendige Biodiversität & Gemeinschaft im Amazonasgebiet',
    og_description: 'Werde Teil unserer offenen Community. Entdecke das traditionelle Chakra-Agroforstsystem in Pastaza und unterstütze realen Waldschutz gemeinsam mit terra utopia e.V.',
    keywords: 'Amazonas Regeneration, Pastaza Ecuador, amazonische Chakra, regenerative Agroforstwirtschaft, Biodiversität, Regenwaldschutz, Edelkakao, Nachhaltigkeit, terra utopia',
  },
  en: {
    title: 'Reforestal | Amazon Regeneration & Agroforestry in Ecuador',
    description: 'Open community for Amazon rainforest regeneration alongside Pastaza communities in Ecuador, in alliance with terra utopia e.V. Biodiversity and agroforestry.',
    og_title: 'Reforestal · Living Biodiversity & Community in the Ecuadorian Amazon',
    og_description: 'Join our open community. Discover the ancestral Amazonian chakra model in Pastaza and support real rainforest protection alongside terra utopia e.V.',
    keywords: 'Amazon rainforest regeneration, Pastaza Ecuador, Amazonian chakra, regenerative agroforestry, native biodiversity, fine aroma cacao, forest conservation, terra utopia',
  },
  fr: {
    title: 'Reforestal | Régénération Amazonienne & Chakra en Équateur',
    description: 'Communauté ouverte dédiée à la régénération amazonienne avec Pastaza, Équateur, en alliance avec terra utopia e.V. Biodiversité vivante et agroforesterie.',
    og_title: 'Reforestal · Biodiversité vivante et communauté en Amazonie équatorienne',
    og_description: "Rejoignez notre communauté ouverte. Découvrez le modèle ancestral de la chakra amazonienne à Pastaza et soutenez la protection réelle de la forêt avec terra utopia e.V.",
    keywords: "régénération Amazonie, Pastaza Équateur, chakra amazonienne, agroforesterie régénérative, biodiversité native, cacao fin d'arôme, conservation forêt tropicale, terra utopia",
  },
};

const CLEAN_CONTENT_REGEX = {
  comments: /\/\*[\s\S]*?\*\/|\/\/.*$/gm,
  templateLiterals: /`[\s\S]*?`/g,
  strings: /'[^']*'|"[^"]*"/g,
  jsxExpressions: /\{.*?\}/g,
  htmlEntities: {
    quot: /&quot;/g,
    amp: /&amp;/g,
    lt: /&lt;/g,
    gt: /&gt;/g,
    apos: /&apos;/g
  }
};

const EXTRACTION_REGEX = {
  route: /<Route\s+[^>]*>/g,
  path: /path=["']([^"']+)["']/,
  element: /element=\{<(\w+)[^}]*\/?\s*>\}/,
  helmet: /<Helmet[^>]*?>([\s\S]*?)<\/Helmet>/i,
  helmetTest: /<Helmet[\s\S]*?<\/Helmet>/i,
  title: /<title[^>]*?>\s*(.*?)\s*<\/title>/i,
  description: /<meta\s+name=["']description["']\s+content=["'](.*?)["']/i
};

function cleanContent(content) {
  return content
    .replace(CLEAN_CONTENT_REGEX.comments, '')
    .replace(CLEAN_CONTENT_REGEX.templateLiterals, '""')
    .replace(CLEAN_CONTENT_REGEX.strings, '""');
}

function cleanText(text) {
  if (!text) return text;
  
  return text
    .replace(CLEAN_CONTENT_REGEX.jsxExpressions, '')
    .replace(CLEAN_CONTENT_REGEX.htmlEntities.quot, '"')
    .replace(CLEAN_CONTENT_REGEX.htmlEntities.amp, '&')
    .replace(CLEAN_CONTENT_REGEX.htmlEntities.lt, '<')
    .replace(CLEAN_CONTENT_REGEX.htmlEntities.gt, '>')
    .replace(CLEAN_CONTENT_REGEX.htmlEntities.apos, "'")
    .trim();
}

function extractRoutes(appJsxPath) {
  if (!fs.existsSync(appJsxPath)) return new Map();

  try {
    const content = fs.readFileSync(appJsxPath, 'utf8');
    const routes = new Map();
    const routeMatches = [...content.matchAll(EXTRACTION_REGEX.route)];
    
    for (const match of routeMatches) {
      const routeTag = match[0];
      const pathMatch = routeTag.match(EXTRACTION_REGEX.path);
      const elementMatch = routeTag.match(EXTRACTION_REGEX.element);
      const isIndex = routeTag.includes('index');
      
      if (elementMatch) {
        const componentName = elementMatch[1];
        let routePath;
        
        if (isIndex) {
          routePath = '/';
        } else if (pathMatch) {
          routePath = pathMatch[1].startsWith('/') ? pathMatch[1] : `/${pathMatch[1]}`;
        }
        
        routes.set(componentName, routePath);
      }
    }

    return routes;
  } catch (error) {
    return new Map();
  }
}

function findReactFiles(dir) {
  return fs.readdirSync(dir).map(item => path.join(dir, item));
}

function extractHelmetData(content, filePath, routes) {
  const cleanedContent = cleanContent(content);
  
  if (!EXTRACTION_REGEX.helmetTest.test(cleanedContent)) {
    return null;
  }
  
  const helmetMatch = content.match(EXTRACTION_REGEX.helmet);
  if (!helmetMatch) return null;
  
  const helmetContent = helmetMatch[1];
  const titleMatch = helmetContent.match(EXTRACTION_REGEX.title);
  const descMatch = helmetContent.match(EXTRACTION_REGEX.description);
  
  const title = cleanText(titleMatch?.[1]);
  const description = cleanText(descMatch?.[1]);
  
  const fileName = path.basename(filePath, path.extname(filePath));
  const url = routes.length && routes.has(fileName) 
    ? routes.get(fileName) 
    : generateFallbackUrl(fileName);
  
  return {
    url,
    title: title || 'Untitled Page',
    description: description || 'No description available'
  };
}

function generateFallbackUrl(fileName) {
  const cleanName = fileName.replace(/Page$/, '').toLowerCase();
  return cleanName === 'app' ? '/' : `/${cleanName}`;
}

function generateSeoSection() {
  const lines = Object.entries(SEO_LANGS).map(([lang, seo]) =>
    `- [${lang}] ${seo.title} — ${seo.description} og:title="${seo.og_title}" og:description="${seo.og_description}" keywords: ${seo.keywords}`
  );
  return `## SEO (${SITE_URL})\n${lines.join('\n')}`;
}

function generateLlmsTxt(pages) {
  const sortedPages = pages.sort((a, b) => a.title.localeCompare(b.title));
  const pageEntries = sortedPages.map(page =>
    `- [${page.title}](${page.url}): ${page.description}`
  ).join('\n');

  const pagesSection = pageEntries ? `## Pages\n${pageEntries}` : '## Pages\n- (no Helmet pages detected)';
  return `# Reforestal — ${SITE_URL}\n\n${generateSeoSection()}\n\n${pagesSection}`;
}

function ensureDirectoryExists(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function processPageFile(filePath, routes) {
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    return extractHelmetData(content, filePath, routes);
  } catch (error) {
    console.error(`❌ Error processing ${filePath}:`, error.message);
    return null;
  }
}

function main() {
  const pagesDir = path.join(process.cwd(), 'src', 'pages');
  const appJsxPath = path.join(process.cwd(), 'src', 'App.jsx');

  let pages = [];
  
  if (!fs.existsSync(pagesDir)) {
    pages.push(processPageFile(appJsxPath, []))
    pages = pages.filter(Boolean);
  } else {
    const routes = extractRoutes(appJsxPath);
    const reactFiles = findReactFiles(pagesDir);

    pages = reactFiles
      .map(filePath => processPageFile(filePath, routes))
      .filter(Boolean);
  }

  if (pages.length === 0) {
    console.warn('⚠️ No pages with Helmet components found — llms.txt se genera solo con la sección SEO.');
  }

  const llmsTxtContent = generateLlmsTxt(pages);
  const outputPath = path.join(process.cwd(), 'public', 'llms.txt');

  ensureDirectoryExists(path.dirname(outputPath));
  fs.writeFileSync(outputPath, llmsTxtContent, 'utf8');
  console.log(`✅ llms.txt generado (${pages.length} página(s) + SEO en ${Object.keys(SEO_LANGS).length} idiomas)`);
}

const isMainModule = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMainModule) {
  main();
}
