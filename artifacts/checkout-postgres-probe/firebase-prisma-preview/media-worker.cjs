// Single-use process. FFmpeg sees only its memory filesystem, never application secrets.
const fs=require('node:fs');
const path=require('node:path');
global.self={location:{href:'file:///ffmpeg-core.js'}};
const core=fs.existsSync(path.join(__dirname,'ffmpeg-core.cjs'))
  ? path.join(__dirname,'ffmpeg-core.cjs') : require.resolve('@ffmpeg/core');
const fail=()=>{process.exitCode=2;};
async function main(){
  const m=await require(core)({wasmBinary:fs.readFileSync(core.replace(/\.c?js$/,'.wasm'))});
  const {FS}=m;
  const type=process.argv[2];
  if(type==='sample'){
    if(m.exec('-f','lavfi','-i','testsrc=size=128x96:rate=12','-t','1','-pix_fmt','yuv420p','-c:v','libx264','out.mp4'))return fail();
    process.stdout.write(FS.readFile('out.mp4'));
    return;
  }
  const chunks=[];
  for await (const chunk of process.stdin)chunks.push(chunk);
  const bytes=Buffer.concat(chunks);
  if(!bytes.length||bytes.length>3145728)return fail();
  const video=type==='video/mp4';
  const demux=video?'mov':type==='image/png'?'png_pipe':'jpeg_pipe';
  FS.writeFile('source',bytes);
  const input=['-protocol_whitelist','file','-f',demux,'-i','source'];
  // This core may leave ret at -1 on success. Require a complete, parseable stream description.
  if(m.ffprobe('-v','error','-show_streams','-show_format','-of','json',...input,'-o','meta.json')>0)return fail();
  const {streams,format}=JSON.parse(FS.readFile('meta.json',{encoding:'utf8'}));
  const images=streams.filter(x=>x.codec_type==='video');
  const v=images[0];
  if(images.length!==1||!v.width||!v.height||v.width*v.height>(video?2073600:12000000)
      ||streams.length>(video?2:1)||v.disposition?.attached_pic)return fail();
  if(video){
    if(v.codec_name!=='h264'||!(+format.duration>0&&+format.duration<=15)||+v.nb_frames>900
      ||streams.some(x=>x!==v&&(x.codec_type!=='audio'||x.codec_name!=='aac')))return fail();
  } else if(v.codec_name!==(type==='image/png'?'png':'mjpeg'))return fail();
  m.reset();
  const output=video?'result.mp4':'result.jpg';
  const args=video?['-map','0:a:0?','-c:a','aac','-b:a','96k','-ac','2','-t','15','-vf',
    'scale=w=min(854\\,iw):h=min(854\\,ih):force_original_aspect_ratio=decrease:force_divisible_by=2,fps=24',
    '-pix_fmt','yuv420p','-c:v','libx264','-preset','veryfast','-crf','26','-maxrate','1100k','-bufsize','1200k','-movflags','+faststart']
    :['-vf','scale=w=min(1600\\,iw):h=min(1600\\,ih):force_original_aspect_ratio=decrease','-frames:v','1','-q:v','3'];
  if(m.exec('-v','error','-xerror','-threads','1',...input,'-map','0:v:0','-map_metadata','-1','-map_chapters','-1',
    ...args,output))return fail();
  const result=FS.readFile(output);
  if(!result.length||result.length>3145728)return fail();
  process.stdout.write(result);
}
main().catch(()=>{process.exitCode=3;});
