'use client';
import { useState } from 'react';
import { Star } from 'lucide-react';
import { usePreviewAction } from '../../../../lib/use-preview-action';

type Review = {id:string;rating:number;content?:string|null;mediaUrls?:string[]};
type Item = {orderItemId:string;productName:string};
const field='w-full rounded-lg border border-slate-300 p-3 text-sm';

function ItemReview({item,review}:{item:Item;review:Review|null}) {
  const {submit,error,pending}=usePreviewAction();
  const [rating,setRating]=useState(review?.rating??0);
  const [file,setFile]=useState<File>();
  const files=(review?.mediaUrls??[]).filter(url=>/^\/api\/firebase-preview\/media\?id=[a-f0-9-]{36}&kind=(video|image)$/.test(url));
  const orderItemId=item.orderItemId;
  return <form className="space-y-3 border-t border-slate-100 py-4" onSubmit={e=>{
    e.preventDefault();
    const content=new FormData(e.currentTarget).get('content');
    const remove=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('data-remove');
    if(remove&&review){
      if(confirm('Gỡ tệp này khỏi đánh giá?'))void submit('feedback',{action:'edit',id:review.id,orderItemId,
        rating:review.rating,content:review.content??'',remove});
      return;
    }
    void submit('feedback',{...(review?{action:'edit',id:review.id}:{action:'create'}),orderItemId,rating,content},!review,file);
  }}>
    <p className="text-sm font-medium">{item.productName}</p>
    <div className="flex gap-1" role="group" aria-label="Chọn số sao">
      {[1,2,3,4,5].map(n=><button type="button" key={n} aria-pressed={rating===n} aria-label={n+' sao'}
        className="p-1 text-amber-500" disabled={pending} onClick={()=>setRating(n)}>
        <Star fill={rating>=n?'currentColor':'none'} />
      </button>)}
    </div>
    <textarea name="content" className={field} maxLength={1000} defaultValue={review?.content??''}
      aria-label={'Nhận xét về '+item.productName} placeholder="Chia sẻ trải nghiệm của bạn" />
    {files.length>0&&<div className="grid gap-3 sm:grid-cols-3">{files.map(url=>
      <figure key={url} className="min-w-0">
        {url.endsWith('video')?<video playsInline controls preload="metadata" className="w-full rounded-lg" src={url}/>:
          <img className="max-h-48 rounded-lg object-contain" src={url} alt={'Ảnh đánh giá '+item.productName}/>}
        <figcaption className="flex gap-4 py-2 text-sm">
          <a className="underline" href={url+'&original=1'} download>Tải bản gốc</a>
          <button disabled={pending} data-remove={new URLSearchParams(url.split('?')[1]).get('id')} className="text-danger">Gỡ tệp</button>
        </figcaption>
      </figure>)}</div>}
    {files.length<3&&<label className="block text-sm">Đính kèm ảnh hoặc video ({files.length}/3)
      <input type="file" accept="image/jpeg,image/png,video/mp4" disabled={pending}
        className="block w-full py-2" onChange={e=>setFile(e.target.files?.[0])}/>
      <span className="text-xs text-ink-muted">Mỗi lần lưu thêm 1 tệp, tối đa 3 MiB. JPEG, PNG hoặc MP4 H.264 tối đa 15 giây.</span>
    </label>}
    {pending&&<p role="status">{file?'Đang tải và xử lý tệp…':'Đang lưu…'}</p>}
    <div className="flex gap-3">
      <button className="btn-primary btn-md" disabled={pending||!rating}>{review?'Lưu thay đổi':'Gửi đánh giá'}</button>
      {review&&<button type="button" className="btn-outline btn-md text-danger" disabled={pending}
        onClick={()=>{if(confirm('Xóa đánh giá này?'))void submit('feedback',{action:'delete',id:review.id,orderItemId});}}>Xóa</button>}
    </div>
    {error&&<p role="alert" className="text-danger">{error}</p>}
  </form>;
}
export function OrderReviews({items,initialReviews}:{items:Item[];initialReviews:Record<string,Review|null>}) {
  return <section className="card p-5 mb-4"><h3 className="font-semibold mb-3">Đánh giá sản phẩm</h3>
    {items.map(item=><ItemReview key={item.orderItemId} item={item} review={initialReviews[item.orderItemId]}/>)}
  </section>;
}

export function ReportButton({targetId,className,label}:{targetId:string;targetType:'ORDER';variant:string;className:string;label:string}) {
  const [open,setOpen]=useState(false);
  const {submit,error,pending}=usePreviewAction();
  return <>
    <button type="button" className={className} aria-expanded={open} onClick={()=>setOpen(!open)}>{open?'Đóng':label}</button>
    {open&&<form className="basis-full space-y-3" onSubmit={e=>{
      e.preventDefault();
      const data=new FormData(e.currentTarget);
      void submit('feedback',{action:'report',orderId:targetId,category:data.get('category'),description:data.get('description')},true);
    }}>
      <select className={field} aria-label="Lý do báo cáo" name="category">
        {Object.entries({OTHER:'Khác',SCAM:'Lừa đảo',FRAUD:'Gian lận',FAKE:'Hàng giả',HARASSMENT:'Quấy rối',SPAM:'Thư rác'})
          .map(([key,value])=><option key={key} value={key}>{value}</option>)}
      </select>
      <textarea className={field} aria-label="Nội dung báo cáo" name="description" required maxLength={2000} placeholder="Mô tả vấn đề với đơn hàng" />
      <button disabled={pending} className="btn-primary btn-md">Gửi báo cáo</button>
      {error&&<p role="alert" className="text-danger">{error}</p>}
    </form>}
  </>;
}
