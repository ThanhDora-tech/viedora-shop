const {createHash,randomUUID}=require('node:crypto');
const {readFile,writeFile,rename,mkdir,unlink}=require('node:fs/promises');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const revision='761b726dd34fb83930e26aab4e9ac3899aa1fa78';
const files=[
  ['onnx/model_quantized.onnx',118308185,'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193'],
  ['tokenizer.json',17082730,'0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39']
];
const root=join(tmpdir(),'viedora-e5-'+revision);
async function load([file,size,expected]){
  const path=join(root,file.split('/').pop());
  const valid=b=>b.length===size&&createHash('sha256').update(b).digest('hex')===expected;
  const found=await readFile(path).catch(()=>null);
  if(found&&valid(found))return path;
  const response=await fetch('https://huggingface.co/Xenova/multilingual-e5-small/resolve/'+revision+'/'+file,
    {signal:AbortSignal.timeout(85000)});
  if(!response.ok)throw Error('Model HTTP '+response.status);
  const bytes=Buffer.from(await response.arrayBuffer());
  if(!valid(bytes))throw Error('Model checksum');
  const unique=path+'.'+randomUUID();
  await writeFile(unique,bytes,{flag:'wx'});
  try{await rename(unique,path);}finally{await unlink(unique).catch(()=>{});}
  return path;
}
async function weights(){
  await mkdir(root,{recursive:true});
  return Promise.all(files.map(load));
}
module.exports={weights};
if(require.main===module)weights().then(()=>console.log('E5 and tokenizer verified',revision)).catch(error=>{
  console.error(error.message,error.cause?.code);process.exitCode=1;
});
