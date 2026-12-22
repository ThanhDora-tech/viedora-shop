import {execFile} from 'node:child_process';
import {join} from 'node:path';
import {ApiError} from './backend';

export const model='multilingual-e5-small/761b726d-extractive-v1';
let running=false;
type Vector=number[];
function dot(a:Vector,b:Vector){return a.reduce((n,x,i)=>n+x*b[i],0);}
async function embed(texts:string[]):Promise<Vector[]>{
  if(running)throw new ApiError(429,'ai-busy');
  const cwd=process.cwd();
  const worker=process.env.VERCEL==='1'?join(cwd,'private-ai','worker.cjs'):
    join(cwd,cwd.endsWith('firebase-prisma-preview')?'':'artifacts/checkout-postgres-probe/firebase-prisma-preview','model-runtime','worker.cjs');
  running=true;
  try{
    return await new Promise<Vector[]>((resolve,reject)=>{
      const child=execFile(process.execPath,[worker],{timeout:105000,maxBuffer:3*1024*1024,windowsHide:true,
        env:process.platform==='win32'?{SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP}:{TMPDIR:'/tmp'}},
        (error,stdout)=>{
          try{
            if(!error){
              const rows=JSON.parse(stdout);
              if(rows.length===texts.length&&rows.every((r:number[])=>r.length===384&&r.every(Number.isFinite)))return resolve(rows);
            }
          }catch{}
          reject(new ApiError(503,error?.code===3?'ai-download':error?.code===1?'ai-runtime':'ai-unavailable'));
        });
      child.stdin?.on('error',()=>{}).end(JSON.stringify(texts));
    });
  }finally{running=false;}
}
export type Fact={source:string;text:string};
export type Review={content:string;rating:number};
function words(s:string){
  return s.toLowerCase().normalize('NFC').match(/[\p{L}\d]+/gu)?.filter(w=>w.length>1&&
    !['tôi','có','bao','nhiêu','thế','nào','sản','phẩm','shop','được','không','của','này','cho','như','vậy','là','với'].includes(w))??[];
}
export async function answer(question:string,facts:Fact[]){
  const [q,...passages]=await embed(['query: '+question,...facts.map(f=>'passage: '+f.text)]);
  const keys=new Set(words(question));
  const scores=facts.map((fact,i)=>{
    const overlap=[...new Set(words(fact.text))].filter(w=>keys.has(w)).length;
    const similarity=dot(q,passages[i]);
    return {fact,overlap,similarity,score:similarity+Math.min(3,overlap)*0.025};
  }).sort((a,b)=>b.score-a.score);
  const best=scores[0];
  if(!best||!keys.size||best.similarity<(best.overlap?0.77:0.845))throw new ApiError(422,'ai-context');
  return {answer:best.fact.text,source:best.fact.source};
}
export async function summarize(reviews:Review[]){
  // Use the reviewer's stars when one short comment has ambiguous polarity.
  const clauses=reviews.flatMap((r,i)=>r.content.split(/(?:[.!?;\n,]+|\s+nhưng\s+)/iu)
    .map(text=>text.trim().slice(0,170)).filter(text=>words(text).length>0).slice(0,3)
    .map(text=>({text,i,rating:r.rating}))).slice(0,100);
  if(new Set(clauses.map(c=>c.i)).size<3)throw new ApiError(422,'ai-reviews');
  const [good,bad,...v]=await embed([
    'query: Khách hàng hài lòng, đánh giá tích cực, chất lượng tốt, đáng khen.',
    'query: Khách hàng thất vọng, đánh giá tiêu cực, dịch vụ tệ, cần cải thiện.',
    ...clauses.map(c=>'query: '+c.text)
  ]);
  type Group={text:string;positive:boolean;members:Set<number>;vector:Vector};
  const groups:Group[]=[];
  clauses.forEach(({text,i,rating},index)=>{
    const vector=v[index];
    const polarity=dot(vector,good)-dot(vector,bad);
    const single=clauses.filter(c=>c.i===i).length===1;
    const score=single&&rating!==3&&Math.abs(polarity)<0.035?(rating-3)*0.01:polarity;
    if(Math.abs(score)<0.003)return;
    const positive=score>0;
    const similar=groups.find(g=>g.positive===positive&&(g.text===text||dot(g.vector,vector)>=0.91));
    if(similar)similar.members.add(i);
    else groups.push({text,positive,members:new Set([i]),vector});
  });
  const topics=(positive:boolean)=>groups.filter(g=>g.positive===positive)
    .sort((a,b)=>b.members.size-a.members.size).slice(0,5).map(g=>({text:g.text,count:g.members.size}));
  const pros=topics(true),cons=topics(false);
  if(!pros.length&&!cons.length)throw new ApiError(422,'ai-context');
  return {pros,cons,count:reviews.length};
}
