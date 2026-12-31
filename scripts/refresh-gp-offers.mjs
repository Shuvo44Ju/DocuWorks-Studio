import fs from 'node:fs/promises';
import { load } from 'cheerio';

const ROOT = 'https://www.grameenphone.com/personal/plans-offers';
const SOURCES = [
  {url:ROOT+'/internet-packages',kind:'catalog'},
  {url:ROOT+'/internet-packages/bundle-packs',kind:'catalog'},
  {url:'https://amp.grameenphone.com/personal/plans-offers/internet-packages/all-rounder-packs',kind:'catalog'},
  {url:ROOT+'/offers/bonus-minute-offer',kind:'minute-table'},
  {url:ROOT+'/offers/300-minutes-30-days',kind:'minute-detail'},
  {url:ROOT+'/offers/425-minutes-tk-319',kind:'minute-detail'},
  {url:ROOT+'/offers/all-one-minute-pack',kind:'minute-table'},
  {url:ROOT+'/offers/870-min-30-days-547-tk',kind:'minute-detail'},
  {url:ROOT+'/offers/820-minutes-tk519',kind:'minute-detail'},
  {url:ROOT+'/offers/15-gb-200-minutes',kind:'detail'},
  {url:ROOT+'/offers/30gb-300m',kind:'detail'},
  {url:ROOT+'/offers/30gb-500m',kind:'detail'},
  {url:ROOT+'/offers/60-gb-1500-minutes',kind:'detail'}
];

function clean(value) {
  return String(value || '')
    .replace(/&nbsp;|&#160;/gi,' ')
    .replace(/&amp;/gi,'&').replace(/&#39;|&apos;/gi,"'")
    .replace(/&quot;/gi,'"').replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(Number(n)))
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,' ')
    .replace(/<\/(tr|p|div|h[1-6]|li|section|article)>/gi,' ')
    .replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
}

const offers = new Map();
function add(o) {
  if (!o || !o.name || !Number.isFinite(o.price) || o.price<=0 ||
      !Number.isFinite(o.data) || o.data<0 || !Number.isFinite(o.minutes) ||
      o.minutes<0 || o.days!==30 || (!o.data && !o.minutes)) return;
  const type=o.data>0 && o.minutes>0?'combo':o.data>0?'internet':'minutes';
  const key=[o.data,o.minutes,o.price].join('|');
  const id='gp-feed-'+o.name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  offers.set(key,{id,name:o.name,type,data:o.data,minutes:o.minutes,price:o.price,days:30,source:o.source,sourceType:'gp-public'});
}

function parseCatalog(html,url) {
  const $=load(html);
  const seen=new Set();
  $('*').each((_,el)=>{
    const text=$(el).text().replace(/\s+/g,' ').trim();
    if(text.length<12 || text.length>240) return;
    const dataMatch=text.match(/(\d+(?:\.\d+)?)\s*GB/i);
    const minuteMatch=text.match(/(\d[\d,]*)\s*Minutes?/i);
    const priceMatch=text.match(/(?:TK|Tk|৳)\s*([\d,]+)/i);
    const validityMatch=text.match(/(?:Validity\s*:?\s*)(\d+)\s*Days/i);
    if(!dataMatch || !priceMatch || !validityMatch || Number(validityMatch[1])!==30) return;
    const data=Number(dataMatch[1]);
    const minutes=minuteMatch?Number(minuteMatch[1].replace(/,/g,'')):0;
    const price=Number(priceMatch[1].replace(/,/g,''));
    const key=[data,minutes,price].join('|');
    if(seen.has(key)) return;
    seen.add(key);
    add({name:minutes?data+' GB + '+minutes+' Minutes':data+' GB Internet',data,minutes,price,days:30,source:url});
  });
}

function parseMinuteTable(html,url) {
  const rows=[...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(m=>clean(m[1]));
  for (const row of rows) {
    if (!/30\s*Days/i.test(row)) continue;
    const priceMatch=row.match(/^\D*(\d[\d,]*)/);
    const minuteMatch=row.match(/(\d[\d,]*)\s*(?:mins?|minutes)\b/i);
    if (priceMatch && minuteMatch) {
      const minutes=Number(minuteMatch[1].replace(/,/g,''));
      add({name:minutes+' Minutes',data:0,minutes,price:Number(priceMatch[1].replace(/,/g,'')),days:30,source:url});
      continue;
    }
    const nums=row.match(/\d[\d,]*/g)||[];
    if (nums.length>=4) {
      const price=Number(nums[0].replace(/,/g,''));
      const beforeValidity=row.split(/30\s*Days/i)[0];
      const values=(beforeValidity.match(/\d[\d,]*/g)||[]).slice(1).map(x=>Number(x.replace(/,/g,'')));
      const minutes=Math.max(...values);
      if (price && minutes) add({name:minutes+' Minutes',data:0,minutes,price,days:30,source:url});
    }
  }
}

function parseMinuteDetail(html,url) {
  const text=clean(html);
  const h1=(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)||[,''])[1];
  const heading=clean(h1);
  const minuteMatch=heading.match(/(\d[\d,]*)\s*(?:min|minutes)\b/i)||text.match(/(\d[\d,]*)\s*(?:min|minutes)\s*(?:30\s*days|at\s*TK)/i);
  const priceMatch=heading.match(/(?:TK|MRP)\s*([\d,]+)/i)||text.match(/(?:TK|MRP)\s*([\d,]+)/i);
  if (minuteMatch && priceMatch && /30\s*days/i.test(text)) {
    const minutes=Number(minuteMatch[1].replace(/,/g,''));
    add({name:minutes+' Minutes',data:0,minutes,price:Number(priceMatch[1].replace(/,/g,'')),days:30,source:url});
  }
}

function parseVoiceCatalog(html,url) {
  const text=clean(html);
  const re=/(\d[\d,]*)\s*(?:min|minutes)\s*30\s*days\s*(?:at\s*)?(\d[\d,]*)\s*TK/gi;
  for (const m of text.matchAll(re)) {
    const minutes=Number(m[1].replace(/,/g,''));
    const price=Number(m[2].replace(/,/g,''));
    add({name:minutes+' Minutes',data:0,minutes,price,days:30,source:url});
  }
}

function parseDetail(html,url) {
  const text=clean(html);
  const title=clean((html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)||[,''])[1]);
  const sourceText=title+' '+text;
  const dataMatch=sourceText.match(/(\d+(?:\.\d+)?)\s*GB/i);
  const minuteMatch=sourceText.match(/(\d[\d,]*)\s*Minutes?/i);
  const priceMatch=sourceText.match(/(?:TK|MRP)\s*([\d,]+)/i);
  if (priceMatch && /30\s*days/i.test(text) && (dataMatch||minuteMatch)) {
    const name=title || ((dataMatch?dataMatch[1]+' GB':'')+(minuteMatch?' + '+minuteMatch[1]+' Minutes':''));
    add({name,data:dataMatch?Number(dataMatch[1]):0,minutes:minuteMatch?Number(minuteMatch[1].replace(/,/g,'')):0,price:Number(priceMatch[1].replace(/,/g,'')),days:30,source:url});
  }
}

for (const source of SOURCES) {
  try {
    const response=await fetch(source.url,{headers:{'user-agent':'Mozilla/5.0 (compatible; GPDealFinder/1.0)'},signal:AbortSignal.timeout(25000)});
    if (!response.ok) throw new Error('HTTP '+response.status);
    const html=await response.text();
    if (source.kind==='catalog') parseCatalog(html,source.url);
    else if (source.kind==='minute-table') parseMinuteTable(html,source.url);
    else if (source.kind==='minute-detail') parseMinuteDetail(html,source.url);
    else if (source.kind==='voice-catalog') parseVoiceCatalog(html,source.url);
    else parseDetail(html,source.url);
    console.log('Fetched '+source.url);
  } catch(error) {
    console.warn('Skipped '+source.url+': '+error.message);
  }
}

if (offers.size<3) throw new Error('Only '+offers.size+' offers parsed; refusing to replace the last good catalogue.');
const output={source:'Grameenphone official public offer pages',checkedAt:new Date().toISOString(),offers:[...offers.values()].sort((a,b)=>a.price-b.price)};
await fs.mkdir('data',{recursive:true});
await fs.writeFile('data/gp-offers.json',JSON.stringify(output,null,2)+'\n');
console.log('Saved '+output.offers.length+' official 30-day offers.');
