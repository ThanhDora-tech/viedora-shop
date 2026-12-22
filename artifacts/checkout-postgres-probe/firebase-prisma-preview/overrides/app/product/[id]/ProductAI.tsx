'use client';
import {useState} from 'react';
import {MessageCircle,Send,Star} from 'lucide-react';
import {field} from '../../cart/shop';
import {loginPath} from '../../../lib/return-path';
type Topic={text:string;count:number};
type Summary={result:{count:number;pros:Topic[];cons:Topic[]};createdAt:string;cached:boolean};
type Exchange={question:string;answer:string;source:string};
import {budgetMessages} from '../../../lib/budget-messages';
const errors:Record<string,string>={
  ...budgetMessages,
  'ai-reviews':'Cần ít nhất 3 nhận xét có nội dung để tóm tắt.',
  'ai-context':'Chưa đủ thông tin đáng tin cậy để trả lời. Bạn có thể nhắn trực tiếp cho shop.',
  'ai-limit':'Đã hết lượt AI hôm nay. Vui lòng thử lại vào ngày mai.',
  'ai-download':'Chưa tải được mô hình. Vui lòng thử lại sau.',
  'ai-busy':'AI đang xử lý một yêu cầu khác. Hãy thử lại sau.',
  'ai-changed':'Nguồn thông tin vừa thay đổi. Hãy gửi lại câu hỏi.',
  product:'Sản phẩm không còn được hiển thị.',
  permission:'Phiên này không có quyền sử dụng trợ lý.'
};
export function ProductAI({id,signedIn}:{id:string;signedIn:boolean}){
  const [question,setQuestion]=useState('');
  const [history,setHistory]=useState<Exchange[]>([]);
  const [summary,setSummary]=useState<Summary>();
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const login=loginPath('/product/'+id);
  async function request(action:'ask'|'summary'){
    if(busy)return;
    setError('');setBusy(action);
    if(action==='summary')setSummary(undefined);
    try{
      const response=await fetch('/api/firebase-preview/ai',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({product:id,action,...(action==='ask'?{question}:{})})});
      if(response.status===401){location.assign(login);return;}
      const data=await response.json();
      if(!response.ok){setError(errors[data.error]??'AI hiện không khả dụng. Vui lòng thử lại sau.');return;}
      if(action==='ask'){setHistory([...history.slice(-3),{question,answer:data.answer,source:data.source}]);setQuestion('');}
      else setSummary(data);
    }catch{setError('Chưa nhận được kết quả AI. Hãy kiểm tra kết nối và thử lại.');}
    finally{setBusy('');}
  }
  return <section className="card p-4 md:p-6 text-sm space-y-4" aria-label="Trợ lý sản phẩm">
    <div className="flex gap-2 items-center"><MessageCircle size={19} className="text-primary"/><h2 className="font-semibold text-lg">Hỏi về sản phẩm</h2></div>
    <p className="text-ink-muted">Trợ lý AI tìm đoạn trả lời từ thông tin sản phẩm và tài liệu công khai. Mỗi câu hỏi được xử lý riêng.</p>
    {!signedIn?<a href={login} className="btn-outline btn-md">Đăng nhập để hỏi và xem tóm tắt đánh giá</a>:<>
      <div role="log" className="space-y-3 break-words">{history.map((r,i)=><div key={i} className="space-y-2">
        <p className="ml-auto w-fit max-w-[90%] bg-primary text-white rounded-2xl p-3">{r.question}</p>
        <div className="rounded-xl p-3 bg-surface-muted"><p>{r.answer}</p><p className="text-xs text-ink-muted mt-2">Nguồn · {r.source}</p></div>
      </div>)}</div>
      <form className="flex gap-2 items-end" onSubmit={e=>{e.preventDefault();void request('ask');}}>
        <input className={field+' min-w-0'} name="question" aria-label="Câu hỏi về sản phẩm" placeholder="Sản phẩm nặng bao nhiêu?" required
          value={question} minLength={2} maxLength={360} disabled={!!busy} onChange={e=>setQuestion(e.target.value)}/>
        <button className="btn-primary btn-md shrink-0" disabled={!!busy||question.trim().length<2}><Send size={16}/>Hỏi</button>
      </form>
      <div className="pt-4 border-t flex gap-3 items-center justify-between flex-wrap">
        <h3 className="font-semibold flex items-center gap-2"><Star size={16}/>Ý kiến người mua</h3>
        <button className="btn-outline btn-md" disabled={!!busy} onClick={()=>void request('summary')}>Tóm tắt đánh giá</button>
      </div>
      {busy&&<p role="status" className="text-ink-muted">AI đang xử lý. Lần đầu có thể mất hơn một phút.</p>}
      {error&&<p role="alert" className="text-danger">{error}</p>}
      {summary&&<div className="space-y-3" aria-live="polite">
        <p className="text-ink-muted text-xs">{summary.cached?'Bản đã lưu':'Vừa phân tích'} · {summary.result.count} nhận xét · {new Date(summary.createdAt).toLocaleString('vi-VN')}</p>
        <div className="grid sm:grid-cols-2 gap-3">{(['pros','cons'] as const).map(key=><div className="bg-surface-muted rounded-xl p-3" key={key}>
          <h4 className="font-semibold mb-2">{key==='pros'?'Điểm được khen':'Điểm cần cải thiện'}</h4>
          {!summary.result[key].length&&<p>Chưa có ý kiến rõ ràng.</p>}
          <ul className="space-y-2">{summary.result[key].map((t,i)=><li className="break-words" key={i}>“{t.text}” · {t.count} lượt</li>)}</ul>
        </div>)}</div>
        <p className="text-xs text-ink-muted">AI nhóm các ý tương tự và trích nhận xét tiêu biểu từ tối đa 32 đánh giá gần nhất.</p>
      </div>}
    </>}
  </section>;
}
