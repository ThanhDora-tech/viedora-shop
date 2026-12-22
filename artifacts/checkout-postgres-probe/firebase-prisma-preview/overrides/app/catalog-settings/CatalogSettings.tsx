'use client';
import {useState} from 'react';
import {field,wrap} from '../cart/shop';
import type {Options} from '../inventory/ProductDetails';
const groups=[['categories','category','Danh mục'],['brands','brand','Thương hiệu'],['attributes','attribute','Thuộc tính']] as const;
export function CatalogSettings({options}:{options:Options}){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function submit(form:HTMLFormElement){
    if(busy)return;
    setBusy(true);setError('');
    try{
      const r=await fetch('/api/firebase-preview/catalog-options',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(Object.fromEntries(new FormData(form)))});
      if(r.ok){location.reload();return;}
      setError(r.status===409?'Tên này đã có trong nhóm.':'Kiểm tra tên và quyền quản lý của bạn.');
    }catch{setError('Chưa thể xác nhận. Hãy tải lại trang.');}
    finally{setBusy(false);}
  }
  return <div className={wrap}>
    <h1 className="text-2xl font-semibold">Phân loại sản phẩm</h1>
    <p>Thêm lựa chọn dùng chung cho tất cả cửa hàng. Người mua có thể dùng các lựa chọn này để lọc sản phẩm.</p>
    <form className="card p-5 grid gap-3 sm:grid-cols-[1fr_2fr_auto] items-end" onSubmit={e=>{e.preventDefault();void submit(e.currentTarget);}}>
      <label>Nhóm<select className={field} name="kind">{groups.map(([,k,label])=><option key={k} value={k}>{label}</option>)}</select></label>
      <label>Tên<input name="name" className={field} required maxLength={120}/></label>
      <button className="btn-primary btn-md" disabled={busy}>{busy?'Đang thêm…':'Thêm lựa chọn'}</button>
    </form>
    {error&&<p role="alert" className="text-danger">{error}</p>}
    <div className="grid md:grid-cols-3 gap-4">{groups.map(([key,,label])=><section className="card p-5 space-y-2" key={key}>
      <h2 className="font-semibold">{label} ({options[key].length})</h2>
      {!options[key].length&&<p className="text-ink-muted">Chưa có lựa chọn.</p>}
      <ul>{options[key].map(row=><li className="py-1 break-words" key={row.id}>{row.name}</li>)}</ul>
    </section>)}</div>
  </div>;
}
