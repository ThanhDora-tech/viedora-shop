'use client';
import { useRef, useState } from 'react';

async function upload(file:File,body:Record<string,unknown>){
  if(file.size>3145728)return new Response(null,{status:413});
  if(!['image/jpeg','image/png','video/mp4'].includes(file.type))return new Response(null,{status:422});
  const digest=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
  const hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
  const metadata={orderItemId:body.orderItemId,mime:file.type,size:file.size,hash};
  const path='/api/firebase-preview/media';
  const auth=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(metadata)});
  if(!auth.ok)return auth;
  const form=new FormData();
  form.set('file',file,'review');
  form.set('data',JSON.stringify({metadata,body,proof:await auth.json()}));
  return fetch(path,{method:'PUT',body:form});
}

export function usePreviewAction() {
  const key=useRef('');
  const lock=useRef(false);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState('');
  async function submit(route:'feedback'|'finance',body:Record<string,unknown>,unique=false,file?:File) {
    if(lock.current)return;
    lock.current=true;
    setPending(true);
    setError('');
    try {
      if(unique)key.current ||= crypto.randomUUID();
      const payload=unique?{...body,key:key.current}:body;
      const response=file?await upload(file,payload):await fetch('/api/firebase-preview/'+route,{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(payload),
      });
      if(response.ok && (await response.json()).id) {
        window.location.reload();
        return;
      }
      const code=(await response.json().catch(()=>null))?.error;
      setError(code==='media-quota'?'Kho tệp sắp đầy. Hãy gửi đánh giá không kèm tệp.':
        code==='media-count'?'Mỗi đánh giá có tối đa 3 tệp.':
        code==='media-expired'?'Quyền tải lên đã hết hạn. Vui lòng thử lại.':
        response.status===413?'Tệp vượt quá 3 MiB.':
        response.status===422?'Không đọc được tệp. Chọn JPEG, PNG hoặc MP4 H.264 tối đa 15 giây.':
        response.status===401?'Phiên đã hết hạn. Vui lòng đăng nhập lại.':
        response.status===403?'Bạn không có quyền thực hiện thao tác này.':
        response.status===409?'Dữ liệu đã thay đổi hoặc số dư không đủ. Vui lòng tải lại.':
        'Không thể xử lý. Vui lòng kiểm tra thông tin và thử lại.');
    } catch { setError('Chưa nhận được kết quả. Vui lòng thử lại.'); }
    lock.current=false;
    setPending(false);
  }
  return {submit,error,pending};
}
