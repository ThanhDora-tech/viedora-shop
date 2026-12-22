'use client';
import {useState,useEffect} from 'react';
import {field} from '../cart/shop';

export type Choice={name:string;id:string};
export type Options={categories:Choice[];brands:Choice[];attributes:Choice[]};
export type Details={images:string[];brandId:string|null;categories:{id:string}[];attributes:{name:string;value:string}[]};
export type Photo=File|string;

const api='/api/firebase-preview/inventory';
function post(body:object){
  return fetch(api,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
}
export async function save(body:object,photos?:Photo[]){
  if(!photos)return post(body);
  const files=photos.filter((p):p is File=>typeof p!=='string');
  if(!files.length)return post({...body,images:photos});
  const metadata=await Promise.all(files.map(async file=>{
    const digest=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
    const hash=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
    return {hash,mime:file.type,size:file.size};
  }));
  const result=await post({action:'image-intent',meta:{productId:'id' in body?body.id:null,files:metadata}});
  if(!result.ok)return result;
  const form=new FormData();
  const images=photos.map(p=>typeof p==='string'?p:metadata[files.indexOf(p)].hash);
  form.set('body',JSON.stringify({...body,images}));
  form.set('proof',JSON.stringify(await result.json()));
  for(const file of files)form.append('files',file,'photo');
  return fetch(api,{method:'POST',cache:'no-store',body:form});
}
function Preview({photo}:{photo:Photo}){
  const [url,setUrl]=useState('');
  useEffect(()=>{
    if(typeof photo==='string')return;
    const src=URL.createObjectURL(photo);
    setUrl(src);
    return ()=>URL.revokeObjectURL(src);
  },[photo]);
  const src=typeof photo==='string'?photo:url;
  return src?<img alt="Ảnh sản phẩm" className="rounded-lg aspect-square w-full object-contain bg-surface-muted" src={src}/>:null;
}
export function ProductDetails({options,initial,photos,change}:{options:Options;initial?:Details;photos:Photo[];change:(p:Photo[])=>void}){
  const [error,setError]=useState('');
  const [attributes,setAttributes]=useState(initial?.attributes??[]);
  function add(files:File[]){
    const next=[...photos,...files];
    const uploads=next.filter((p):p is File=>typeof p!=='string');
    if(next.length>4||uploads.some(f=>!['image/png','image/jpeg'].includes(f.type)||!f.size)||
       uploads.reduce((n,f)=>n+f.size,0)>3*1024*1024){
      setError('Kiểm tra định dạng, số ảnh và dung lượng tệp đã chọn.');return;
    }
    setError('');change(next);
  }
  return <section className="card p-4 md:p-6 min-w-0 space-y-4 text-sm">
    <h2 className="font-semibold text-base">Ảnh sản phẩm</h2>
    <p className="text-ink-muted">Tối đa 4 ảnh PNG hoặc JPEG. Tổng tệp mới mỗi lần lưu tối đa 3 MiB. Ảnh đầu tiên là ảnh bìa.</p>
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">{photos.map((photo,i)=>
      <div key={typeof photo==='string'?photo:photo.name+i} className="space-y-2 text-xs">
        <Preview photo={photo}/>
        <div className="flex flex-wrap gap-2">{i===0?<strong>Ảnh bìa</strong>:
          <button className="text-primary" type="button" onClick={()=>change([photo,...photos.filter((_,j)=>i!==j)])}>Đặt làm bìa</button>}
          {typeof photo==='string'&&<a className="underline" href={photo+'&original=1'} download>Tải ảnh gốc</a>}
          <button type="button" className="ml-auto text-danger" onClick={()=>{setError('');change(photos.filter((_,j)=>i!==j));}}>Gỡ ảnh</button>
        </div>
      </div>)}</div>
    {photos.length<4&&<label className="block">Thêm ảnh<input type="file" multiple accept="image/png,image/jpeg" className={field}
      onChange={e=>{add(Array.from(e.target.files??[]));e.target.value='';}}/></label>}
    {error&&<p role="alert" className="text-danger">{error}</p>}
    <h2 className="font-semibold text-base">Thông tin sản phẩm</h2>
    <label className="block">Thương hiệu<select name="brandId" className={field} defaultValue={initial?.brandId??''}>
      <option value="">Chưa chọn thương hiệu</option>
      {options.brands.map(b=><option value={b.id} key={b.id}>{b.name}</option>)}</select></label>
    <fieldset><legend>Danh mục (tối đa 10)</legend>
      <div className="flex flex-wrap gap-3 mt-2 max-h-48 overflow-auto">{options.categories.map(c=>
        <label key={c.id}><input type="checkbox" name="categoryIds" value={c.id} defaultChecked={initial?.categories.some(v=>v.id===c.id)}/> {c.name}</label>)}
        {!options.categories.length&&<span className="text-ink-muted">Chưa có danh mục.</span>}</div>
    </fieldset>
    {attributes.map((a,i)=><div className="grid sm:grid-cols-[1fr_1fr_auto] items-end gap-2" key={i}>
      <label>Thuộc tính<select required name="attribute" className={field} value={a.name}
        onChange={e=>setAttributes(attributes.map((row,j)=>i===j?{...row,name:e.target.value}:row))}>
        <option value="">Chọn thuộc tính</option>
        {options.attributes.map(o=><option key={o.id} disabled={attributes.some((r,j)=>j!==i&&r.name===o.name)}>{o.name}</option>)}
      </select></label>
      <label>Giá trị<input required maxLength={120} name="attributeValue" value={a.value} className={field}
        onChange={e=>setAttributes(attributes.map((row,j)=>i===j?{...row,value:e.target.value}:row))}/></label>
      <button className="btn-outline btn-md" type="button" onClick={()=>setAttributes(attributes.filter((_,j)=>j!==i))}>Gỡ thuộc tính</button>
    </div>)}
    {attributes.length<Math.min(options.attributes.length,20)&&
      <button type="button" className="btn-outline btn-md" onClick={()=>setAttributes([...attributes,{name:'',value:''}])}>Thêm thuộc tính</button>}
    {!options.attributes.length&&<p className="text-ink-muted">Chưa có thuộc tính dùng chung.</p>}
  </section>;
}
