'use client';
import {useEffect,useState} from 'react';
import {BookOpen,FileText} from 'lucide-react';
import {field,wrap} from '../cart/shop';

type Document={id?:string;title:string;content:string;visibility?:string;version?:number};
const api='/api/firebase-preview/knowledge';
const empty:Document={title:'',content:'',visibility:'private'};
export default function Knowledge(){
  const [library,setLibrary]=useState<{owner:boolean;documents:Document[]}>();
  const [draft,setDraft]=useState(empty);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [status,setStatus]=useState('');
  async function load(){
    const r=await fetch(api,{cache:'no-store'});
    if(r.status===401){location.replace('/firebase-preview');return;}
    if(!r.ok)throw Error();
    setLibrary(await r.json());
  }
  useEffect(()=>{void load().catch(()=>setError('Chưa tải được tài liệu.'));},[]);
  async function save(deleted?:Document){
    if(busy||!library?.owner)return;
    if(deleted&&!confirm('Xóa tài liệu “'+deleted.title+'”?'))return;
    setBusy(true);setError('');setStatus('');
    try{
      const body=deleted?{action:'delete',id:deleted.id,version:deleted.version}:
        {...draft,action:draft.id?'replace':'add'};
      const r=await fetch(api,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      if(r.status===401||r.status===403){location.reload();return;}
      if(!r.ok){
        const data=await r.json();
        setError(data.error==='document-limit'?'Đã chạm ngưỡng 36 tài liệu trên Preview.':r.status===429||r.status===503?
          'Tạm dừng tạo tài liệu. Kiểm tra hạn mức và kết nối dịch vụ.':r.status===409?
          'Tài liệu đã thay đổi. Tải lại trang trước khi sửa tiếp.':'Kiểm tra tiêu đề và nội dung tài liệu.');return;
      }
      if(!deleted||deleted.id===draft.id)setDraft(empty);
      await load();setStatus(deleted?'Đã xóa tài liệu.':'Đã lưu tài liệu.');
    }catch{setError('Chưa thể xác nhận kết quả. Hãy tải lại trang.');}
    finally{setBusy(false);}
  }
  return <div className={wrap+' max-w-4xl'}>
    <h1 className="text-2xl font-semibold flex gap-2 items-center"><BookOpen/>Tài liệu chatbot</h1>
    {library&&<p className="text-sm text-ink-muted">{library.owner?'Chỉ mẫu công khai được dùng để trả lời người mua. Tài liệu riêng chỉ bạn có thể đọc.':'Bạn có thể đọc các mẫu đã công khai.'}</p>}
    {library?.owner&&<form className="card p-5" onSubmit={e=>{e.preventDefault();void save();}}>
      <fieldset disabled={busy} className="space-y-3 text-sm min-w-0">
        <h2 className="text-lg font-semibold">{draft.id?'Thay tài liệu':'Thêm tài liệu'}</h2>
        <label className="block">Tiêu đề<input name="title" className={field} value={draft.title} required maxLength={120}
          onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
        <label className="block">Nhập từ tệp TXT hoặc CSV (UTF-8)
          <input type="file" accept=".txt,.csv,text/plain,text/csv" className={field} onChange={async e=>{
            const f=e.target.files?.[0];e.target.value='';if(!f)return;
            try{
              if(f.size>64000||!/[.](txt|csv)$/i.test(f.name))throw Error();
              const content=new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer());
              if(!content.trim()||content.length>16000||content.includes('\u0000'))throw Error();
              setDraft({...draft,title:draft.title||f.name.slice(0,120),content});setError('');
            }catch{setError('Cần tệp văn bản UTF-8 tối đa 16.000 ký tự.');}
          }}/></label>
        <label className="block">Nội dung<textarea rows={6} name="content" className={field} required maxLength={16000}
          value={draft.content} onChange={e=>setDraft({...draft,content:e.target.value})}/></label>
        <label className="block">Phạm vi<select name="visibility" value={draft.visibility} className={field}
          onChange={e=>setDraft({...draft,visibility:e.target.value})}>
          <option value="private">Riêng tư</option><option value="public-sample">Mẫu công khai</option></select></label>
        <div className="flex flex-wrap gap-3"><button className="btn-primary btn-md">{busy?'Đang lưu…':'Lưu tài liệu'}</button>
          {draft.id&&<button type="button" className="btn-outline btn-md" onClick={()=>setDraft(empty)}>Hủy</button>}</div>
      </fieldset>
    </form>}
    {status&&<p role="status">{status}</p>}{error&&<p className="text-danger" role="alert">{error}</p>}
    {!library&&!error&&<p>Đang tải…</p>}
    {library&&!library.documents.length&&<p className="card p-5">Chưa có tài liệu để xem.</p>}
    {library?.documents.map((d,i)=><article className="card p-5 space-y-3 break-words" key={d.id??i}>
      <h2 className="font-semibold flex gap-2 items-start"><FileText className="shrink-0" size={18}/>{d.title}</h2>
      <p className="text-xs text-ink-muted">{d.visibility==='private'?'Riêng tư':'Mẫu công khai'}</p>
      <p className="whitespace-pre-wrap text-sm max-h-64 overflow-auto">{d.content}</p>
      {library.owner&&<div className="flex gap-4 text-sm"><button disabled={busy} className="text-primary" onClick={()=>{
        setDraft(d);setError('');setStatus('');window.scrollTo(0,0);
      }}>Thay tài liệu</button><button disabled={busy} className="text-danger" onClick={()=>void save(d)}>Xóa</button></div>}
    </article>)}
  </div>;
}
