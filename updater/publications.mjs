import {parseHTML} from 'linkedom/worker';

export const STAFF = 'https://www.rug.nl/staff/a.bhattacharya/research?lang=en';
export const PROFILE = 'https://research.rug.nl/en/persons/arkajyoti-bhattacharya/publications/';
const base = 'https://research.rug.nl';
const names = {journal:'Journal articles', conference:'Conference abstracts', preprints:'Preprints', thesis:'PhD thesis'};
const clean = str => String(str ?? '').replace(/\s+/gu, ' ').trim();
const text = (node, selector) => clean(node.querySelector(selector)?.textContent);
const titleKey = str => str.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const doiKey = url => {
  try {
    const u = new URL(url);
    return /^(dx\.)?doi\.org$/.test(u.hostname) ? decodeURIComponent(u.pathname.slice(1)).toLowerCase() : '';
  } catch { return ''; }
};

async function fetchPage(url) {
  const response = await fetch(url, {headers:{Accept:'text/html'}, signal:AbortSignal.timeout(18000)});
  if (!response.ok) throw Error('University source returned HTTP ' + response.status);
  const html = await response.text();
  return parseHTML(html).document;
}
function category(type) {
  if (/abstract|poster|conference contribution/i.test(type)) return 'conference';
  if (/preprint/i.test(type)) return 'preprints';
  if (/thesis|doctoral/i.test(type)) return 'thesis';
  if (/article|review|letter|editorial|comment|contribution to journal/i.test(type)) return 'journal';
  return null;
}
function safeRecordURL(input) {
  const url = new URL(input, base);
  if (url.origin !== base || !url.pathname.startsWith('/en/publications/')) throw Error('Unexpected research record address');
  url.search = ''; url.hash = '';
  return url.href;
}
export function parseRecords(doc, staff) {
  const rows = [...doc.querySelectorAll(staff ? '.pure-title a[href*="/en/publications/"]' : '.rendering_researchoutput h3.title a')];
  if (!rows.length) throw Error('The publication list is missing from the university response');
  return rows.flatMap(anchor => {
    const meta = staff ? anchor.parentElement.nextElementSibling : anchor.closest('.rendering_researchoutput');
    if (!meta) throw Error('Missing publication metadata');
    const sel = name => '.' + (staff ? 'pure-' : '') + name;
    const type = text(meta, sel('type'));
    const kind = category(type);
    if (!kind) {
      if (!type) throw Error('Missing publication type');
      return [];
    }
    const date = text(meta, sel('date'));
    const year = date.match(/\b(?:19|20)\d{2}\b/)?.[0];
    const authors = [...meta.querySelectorAll(sel('person'))].map(a=>clean(a.textContent)).filter(Boolean);
    const title = clean(anchor.textContent);
    if (!year || !authors.length || !title) throw Error('Incomplete citation on the university profile');
    const journal = text(meta, sel('journal')).replace(/^In:\s*/i,'').replace(/\.$/,'');
    const volume = text(meta, sel('volume')), issue = text(meta, sel('journalnumber'));
    const citation = [journal, date, volume && ('vol. ' + volume), issue && ('no. ' + issue)].filter(Boolean).join(', ');
    return [{title, kind, year, authors, citation, url:safeRecordURL(anchor.getAttribute('href'))}];
  });
}
function nextPage(doc, current) {
  const link = doc.querySelector('a[rel="next"], .pages a.nextLink, .pages a.next, .pagination a.next');
  if (!link) return null;
  const u = new URL(link.getAttribute('href'), current);
  if (u.origin !== base || u.pathname !== new URL(PROFILE).pathname) throw Error('Unexpected publications pagination');
  return u.href;
}
export async function collect() {
  let first;
  try {
    first = await fetchPage(PROFILE);
    if (!first.querySelector('.rendering_researchoutput h3.title a')) throw Error('No publication records');
  } catch {
    return {source:'Groningen staff profile (recent outputs)',items:parseRecords(await fetchPage(STAFF),true)};
  }
  const items = [], visited = new Set();
  let url = PROFILE, doc = first;
  while (url) {
    if (visited.has(url) || visited.size >= 100) throw Error('Invalid publications pagination');
    visited.add(url);items.push(...parseRecords(doc,false));url=nextPage(doc,url);
    if (url) doc = await fetchPage(url);
  }
  return {source:'Groningen research portal',items};
}
function normalizedLink(url) {
  return (url || '').replace(/\/$/,'').toLowerCase();
}
function keys(p) {
  return ['url:'+normalizedLink(p.url), 'title:'+p.kind+':'+titleKey(p.title),
    ...(p.doi ? ['doi:'+p.doi.toLowerCase()] : []), ...(doiKey(p.url) ? ['doi:'+doiKey(p.url)] : [])];
}
export function baseline(html) {
  const {document} = parseHTML(html);
  return [...document.querySelectorAll('[data-entry]')].map(e=>{
    const a = e.querySelector('h3 a');
    return {title:clean(a.textContent),url:a.getAttribute('href'),kind:e.closest('[data-category]').id.slice(4)};
  });
}
export async function additions(existing, candidates, resolveDoi = true) {
  const seen = new Set(existing.flatMap(keys));
  const result = [];
  for (const paper of candidates) {
    if (keys(paper).some(key=>seen.has(key))) continue;
    if (resolveDoi) {
      // A repository record may use a different title for an already-curated DOI.
      try {
        const detail = await fetchPage(paper.url);
        const value = detail.querySelector('meta[name="citation_doi"]')?.getAttribute('content');
        if (/^10\.\d{4,9}\/\S+$/i.test(value || '')) paper.doi = value.trim().toLowerCase();
      } catch { /* The institutional record itself is a stable publication link. */ }
    }
    if (keys(paper).some(key=>seen.has(key))) continue;
    result.push(paper);
    for (const key of keys(paper)) seen.add(key);
  }
  return result;
}
function appendRecord(doc, paper) {
  const group = doc.getElementById('pub-'+paper.kind);
  if (!group || !names[paper.kind] || !/^\d{4}$/.test(paper.year)) throw Error('Invalid publication section');
  let section = group.querySelector('[data-year="'+paper.year+'"]');
  if (!section) {
    section = doc.createElement('section');section.setAttribute('data-year',paper.year);
    const heading=doc.createElement('h3');heading.className='pub-year';heading.textContent=paper.year;section.append(heading);
    const next=[...group.querySelectorAll('[data-year]')].find(el=>el.getAttribute('data-year') < paper.year);
    group.insertBefore(section,next || null);
  }
  const article=doc.createElement('article');article.className='entry';article.setAttribute('data-entry','');
  const h3=doc.createElement('h3'), a=doc.createElement('a');
  a.setAttribute('href',paper.doi ? 'https://doi.org/'+paper.doi : safeRecordURL(paper.url));a.textContent=paper.title;h3.append(a);
  const by=doc.createElement('p');
  paper.authors.forEach((value,i)=>{
    if (i) by.append(doc.createTextNode(', '));
    if (/^Bhattacharya,?\s+(A\.?|Arkajyoti)$/i.test(value)) {
      const strong=doc.createElement('strong');strong.textContent=value;by.append(strong);
    } else by.append(doc.createTextNode(value));
  });
  const cite=doc.createElement('p');cite.className='journal';cite.textContent=paper.citation;
  article.append(h3,by,cite);section.insertBefore(article,section.querySelector('[data-entry]'));
}
export function render(html, records) {
  if (!records.length) return html;
  const {document}=parseHTML(html);
  for (const paper of [...records].reverse()) appendRecord(document,paper);
  const list=document.getElementById('year');
  const years=[...new Set([...document.querySelectorAll('[data-year]')].map(s=>s.getAttribute('data-year')))].sort().reverse();
  for (const option of [...list.querySelectorAll('option')].slice(1)) option.remove();
  for (const yr of years) {const option=document.createElement('option');option.textContent=yr;list.append(option);}
  document.querySelector('.fact[href="#publications"] b').textContent=String(document.querySelectorAll('[data-entry]').length);
  return document.toString();
}
