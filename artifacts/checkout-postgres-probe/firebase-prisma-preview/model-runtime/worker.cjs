const {readFile}=require('node:fs/promises');
const {Tokenizer}=require('@huggingface/tokenizers');
const ort=require('onnxruntime-node');
const {weights}=require('../ai-files.cjs');
async function embed(texts){
  const [model,path]=await weights();
  const tokenizer=new Tokenizer(JSON.parse(await readFile(path,'utf8')),{cls_token:'<s>',sep_token:'</s>',pad_token:'<pad>',unk_token:'<unk>'});
  const session=await ort.InferenceSession.create(model,{intraOpNumThreads:2,interOpNumThreads:1,executionMode:'sequential'});
  const vectors=[];
  const rows=texts.map((text,index)=>{
    const {ids}=tokenizer.encode(text);
    return {index,ids:ids.length>160?[...ids.slice(0,159),2]:ids};
  }).sort((a,b)=>a.ids.length-b.ids.length);
  for(let start=0;start<rows.length;start+=6){
    const batch=rows.slice(start,start+6);
    const width=batch.at(-1).ids.length;
    const size=batch.length*width;
    const ids=new BigInt64Array(size).fill(1n),mask=new BigInt64Array(size);
    batch.forEach((row,i)=>{
      ids.set(row.ids.map(BigInt),i*width);
      mask.fill(1n,i*width,i*width+row.ids.length);
    });
    const tensor=x=>new ort.Tensor('int64',x,[batch.length,width]);
    const {last_hidden_state:output}=await session.run({input_ids:tensor(ids),attention_mask:tensor(mask),token_type_ids:tensor(new BigInt64Array(size))});
    const dim=output.dims[2];
    const values=output.data;
    batch.forEach((row,i)=>{
      const v=new Float64Array(dim);
      for(let t=0;t<row.ids.length;t++)for(let d=0;d<dim;d++)v[d]+=values[(i*width+t)*dim+d];
      const norm=Math.hypot(...v);
      vectors[row.index]=Array.from(v,x=>Math.round(x/norm*1e6)/1e6);
    });
    output.dispose();
  }
  await session.release();
  return vectors;
}
async function main(){
  const chunks=[];
  for await(const b of process.stdin)chunks.push(b);
  const texts=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(!Array.isArray(texts)||texts.length>108||texts.some(x=>typeof x!=='string'||x.length>1000))throw Error('Input');
  process.stdout.write(JSON.stringify(await embed(texts)));
}
main().catch(e=>{
  if(process.env.VIEDORA_AI_DIAGNOSTIC==='1')console.error(e.message.slice(0,140));
  process.exitCode=/^Model HTTP|^Model checksum|fetch failed|timeout/i.test(e.message)?3:2;
});
