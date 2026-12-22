'use client';
import {useEffect,useRef,useState} from 'react';
import {ArrowLeft,ImagePlus,MessageCircle,RefreshCw,Send} from 'lucide-react';
import {field,wrap} from '../cart/shop';
import {loginPath} from '../../lib/return-path';

type Room={id:string;name:string;shop:string;updatedAt:string;channel:string};
type Message={id:string;mine:boolean;text:string;image:boolean;createdAt:string};
type Page={rooms?:Room[];room?:Room;messages?:Message[];older?:boolean};
const api='/api/firebase-preview/chat';
import {budgetMessages} from '../../lib/budget-messages';
const errors:Record<string,string>={
  ...budgetMessages,
  permission:'Tài khoản này không có quyền xem tin nhắn riêng.',
  conversation:'Không tìm thấy cuộc trò chuyện.',
  'chat-unavailable':'Shop hiện chưa thể nhận tin nhắn. Vui lòng thử lại sau.',
  'chat-input':'Hãy kiểm tra nội dung tin nhắn và ảnh.',
  'chat-changed':'Lần gửi trước có nội dung khác. Hãy tải lại cuộc trò chuyện.',
  'media-invalid':'Ảnh không hợp lệ. Hãy chọn ảnh PNG hoặc JPEG tối đa 3 MiB.',
  'media-expired':'Lượt tải ảnh đã hết hạn. Hãy gửi lại.',
  'media-quota':'Kho ảnh đã đạt giới hạn. Bạn có thể gửi tin văn bản.'
};
const timestamp=(date:string)=>new Date(date).toLocaleString('vi-VN',{hour:'2-digit',minute:'2-digit',day:'2-digit',month:'2-digit'});
const post=(body:object)=>fetch(api,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
async function upload(body:object,file:File){
  const bytes=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
  const hash=Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
  const result=await post({action:'image-intent',meta:{...body,file:{hash,size:file.size,mime:file.type}}});
  if(!result.ok)return result;
  const data=new FormData();
  data.append('proof',JSON.stringify(await result.json()));
  data.append('image',file,'chat');
  return data;
}
export function ChatPanel({query,customer}:{query:string;customer:boolean}){
  const [page,setPage]=useState<Page>();
  const [failure,setFailure]=useState('');
  const [problem,setProblem]=useState('');
  const [text,setText]=useState('');
  const [photo,setPhoto]=useState<File>();
  const [busy,setBusy]=useState(false);
  const [before,setBefore]=useState('');
  const [refresh,reload]=useState(0);
  const generation=useRef(0),sending=useRef(false),nonce=useRef('');
  const log=useRef<HTMLDivElement>(null);
  function reject(status:number,code:string){
    if(status===401||status===403||status===404){
      generation.current++;
      setPage(undefined);setText('');setPhoto(undefined);setProblem('');
      if(status===401)location.replace(loginPath('/messages'+(query?'?'+query:'')));
    }
    return errors[code]??'Chưa nhận được kết quả. Kiểm tra kết nối rồi tải lại.';
  }
  useEffect(()=>{
    let active=true,loading=false;
    const controller=new AbortController();
    async function load(){
      if(!active||loading||sending.current||document.hidden)return;
      loading=true;
      const current=++generation.current;
      try{
        const params=new URLSearchParams(query);
        if(before)params.set('before',before);
        const response=await fetch(api+'?'+params,{cache:'no-store',signal:controller.signal});
        const data=await response.json();
        if(!active||current!==generation.current)return;
        if(!response.ok){setPage(undefined);setFailure(reject(response.status,data.error));return;}
        setPage(data);setFailure('');
      }catch{
        if(active&&current===generation.current)setFailure('Mất kết nối. Tin mới có thể chưa hiển thị.');
      }finally{loading=false;}
    }
    void load();
    const timer=setInterval(load,15000);
    function resume(){if(!document.hidden)void load();}
    function clear(){setPage(undefined);}
    document.addEventListener('visibilitychange',resume);
    window.addEventListener('online',resume);
    window.addEventListener('pagehide',clear);
    window.addEventListener('pageshow',resume);
    return ()=>{active=false;controller.abort();clearInterval(timer);document.removeEventListener('visibilitychange',resume);
      window.removeEventListener('online',resume);window.removeEventListener('pagehide',clear);window.removeEventListener('pageshow',resume);};
  },[query,refresh,before]);
  const rows=page?.messages??[];
  const newest=rows.at(-1)?.id;
  useEffect(()=>{if(log.current)log.current.scrollTop=before?0:log.current.scrollHeight;},[newest,before]);
  async function send(){
    if(sending.current||(!text.trim()&&!photo))return;
    sending.current=true;generation.current++;setBusy(true);setProblem('');
    nonce.current ||= crypto.randomUUID();
    const target={...Object.fromEntries(new URLSearchParams(query)),nonce:nonce.current};
    const body={...target,text};
    try{
      const data=photo?await upload(target,photo):null;
      if(data instanceof FormData)data.append('body',JSON.stringify(body));
      const response=data instanceof Response?data:data?await fetch(api,{method:'POST',body:data,cache:'no-store'}):await post(body);
      const result=await response.json();
      if(!response.ok){setProblem(reject(response.status,result.error));return;}
      nonce.current='';setText('');setPhoto(undefined);
      if(!query.startsWith('thread='))location.replace('/messages?thread='+result.thread);
      else reload(n=>n+1);
    }catch{setProblem('Chưa xác nhận được tin đã gửi. Hãy kiểm tra kết nối và gửi lại cùng nội dung.');}
    finally{sending.current=false;setBusy(false);}
  }
  const room=page?.room;
  const title=(r:Room)=>customer?r.name:r.name+' · Khách '+r.id.slice(0,8).toUpperCase();
  return <div className={wrap+' max-w-3xl'}>
    <div className="flex gap-3 items-center">
      {query&&<a className="text-primary" aria-label="Về hộp thư" href="/messages"><ArrowLeft/></a>}
      <h1 className="text-xl font-semibold break-words min-w-0">{room?title(room):'Tin nhắn'}</h1>
      <button className="btn-outline btn-md ml-auto shrink-0" aria-label="Tải lại" onClick={()=>reload(n=>n+1)}><RefreshCw size={16}/></button>
    </div>
    {failure&&<p role="alert" className="card p-4 text-danger">{failure}</p>}
    {!page&&!failure&&<p role="status">Đang tải tin nhắn…</p>}
    {page?.rooms&&<section className="card divide-y divide-border-subtle">
      {!page.rooms.length&&<div className="text-center p-8 space-y-3"><MessageCircle className="mx-auto text-primary"/>
        <p>Chưa có tin nhắn.</p>{customer&&<a className="text-primary" href="/search">Tìm sản phẩm để liên hệ shop</a>}</div>}
      {page.rooms.map(r=><a href={'/messages?thread='+r.id} key={r.id} className="flex items-center gap-3 p-4 hover:text-primary">
        <MessageCircle size={19} className="shrink-0 text-primary"/><span className="font-medium break-words min-w-0">{title(r)}</span>
        <time className="ml-auto shrink-0 text-xs text-ink-muted">{timestamp(r.updatedAt)}</time></a>)}
    </section>}
    {room&&<section className="card p-3 md:p-5 space-y-3">
      <p className="text-xs text-ink-muted">{room.channel==='admin'?'Chỉ người mua và chủ dự án xem được cuộc trò chuyện này.':'Cuộc trò chuyện riêng giữa người mua và chủ shop.'}</p>
      <div className="flex gap-4 text-sm text-primary">
        {page.older&&<button onClick={()=>setBefore(rows[0].id)}>Xem tin cũ hơn</button>}
        {before&&<button onClick={()=>setBefore('')}>Về tin mới nhất</button>}
      </div>
      <div role="log" ref={log} className="space-y-3 min-h-48 max-h-[50vh] overflow-y-auto p-2">
        {!rows.length&&<p className="text-center text-sm text-ink-muted py-10">Bắt đầu cuộc trò chuyện với shop.</p>}
        {rows.map(m=><article key={m.id} className={'w-fit max-w-[85%] rounded-2xl py-2 px-3 '+(m.mine?'ml-auto bg-primary text-white':'bg-surface-muted')}>
          {m.image&&<><img src={api+'?image='+m.id} className="rounded-lg max-h-64 object-contain" alt="Ảnh trong cuộc trò chuyện"
            onLoad={()=>{if(log.current&&!before&&m.id===newest)log.current.scrollTop=log.current.scrollHeight;}}/>
            {m.mine&&<a download className="underline text-xs" href={api+'?image='+m.id+'&original=1'}>Tải ảnh gốc</a>}</>}
          {m.text&&<p className="text-sm whitespace-pre-wrap break-words">{m.text}</p>}
          <time className="text-xs opacity-80">{timestamp(m.createdAt)}</time>
        </article>)}
      </div>
      {!before&&<form onSubmit={e=>{e.preventDefault();void send();}}>
        <fieldset disabled={busy} className="space-y-2 min-w-0">
          <textarea className={field} maxLength={2000} aria-label="Tin nhắn" placeholder="Nhập tin nhắn…" value={text}
            onChange={e=>{setText(e.target.value);nonce.current='';}}/>
          {photo&&<button type="button" className="text-xs underline break-all" onClick={()=>{setPhoto(undefined);nonce.current='';}}>Gỡ ảnh {photo.name}</button>}
          <div className="flex flex-wrap gap-2 items-center justify-between">
            <label className="btn-outline btn-md cursor-pointer focus-within:ring-2"><ImagePlus size={16}/>Chọn ảnh
              <input className="sr-only" type="file" accept="image/png,image/jpeg" onChange={e=>{
                const file=e.target.files?.[0];e.target.value='';
                if(!file)return;
                if(!file.size||file.size>3145728||!['image/png','image/jpeg'].includes(file.type)){setProblem(errors['media-invalid']);return;}
                setPhoto(file);nonce.current='';setProblem('');
              }}/>
            </label>
            <button className="btn-primary btn-md disabled:opacity-50" disabled={!text.trim()&&!photo}><Send size={16}/>{busy?'Đang gửi…':'Gửi'}</button>
          </div>
        </fieldset>
      </form>}
    </section>}
    {problem&&<p className="text-danger text-sm" role="alert">{problem}</p>}
  </div>;
}
