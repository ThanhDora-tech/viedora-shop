'use client';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Store,Package,Plus,Pencil,Trash2,ArrowLeft} from 'lucide-react';
import {type Variant,valuesFor,maxSKUs} from '../../lib/variant-values';
import {type Region,type Place,AreaSelect} from '../payment/AreaSelect';
import {field,wrap,money} from '../cart/shop';
import {ProductDetails,save,type Options,type Details,type Photo} from './ProductDetails';

type Shop={id:string;name:string;description:string;version:string;region:Region};
type Sku={value:string;price:number;stock:number;held:number};
type Product={id:string;name:string;description:string;version:string;status:keyof typeof labels;weightGram:number;
  variants:Variant[];skus:Sku[];isHidden:boolean;isApproved:boolean}&Details;
type Props={shop:Shop;products:Product[];editable:boolean;provinces:Place[];options:Options};
const labels={ACTIVE:'Đang bán',INACTIVE:'Ngừng bán',DRAFT:'Bản nháp',BANNED:'Bị khóa'};
import {budgetMessages} from '../../lib/budget-messages';
const messages:Record<string,string>={
  ...budgetMessages,
  'catalog-reference':'Danh mục, thương hiệu hoặc thuộc tính không còn hợp lệ.',
  'media-invalid':'Ảnh không hợp lệ hoặc trùng nhau. Hãy kiểm tra tệp và thử lại.',
  'media-expired':'Lượt tải ảnh đã hết hạn. Hãy lưu lại.',
  'media-quota':'Kho ảnh đã đạt giới hạn. Hãy gỡ bớt ảnh.',
  'inventory-input':'Kiểm tra lại tên, mô tả, cân nặng, giá và số lượng.',
  area:'Khu vực lấy hàng không hợp lệ.',variants:'Kiểm tra tên nhóm, lựa chọn trùng và số phân loại.',
  held:'Có hàng đang giữ cho đơn. Hãy giữ nguyên lựa chọn đó và kiểm tra lại tồn kho.',
  moderated:'Sản phẩm đang bị hạn chế chỉnh sửa.',
  permission:'Phiên này không còn quyền chỉnh sửa.',shop:'Shop đang tạm khóa hoặc quyền bán đã thay đổi.',
  changed:'Thông tin đã thay đổi. Hãy tải lại trang trước khi sửa tiếp.',
  product:'Không tìm thấy sản phẩm trong shop của bạn.',
};
const restricted=(p:Product)=>p.isHidden||p.status==='BANNED'||p.status==='ACTIVE'&&!p.isApproved;
const total=(skus:Sku[])=>skus.reduce((n,s)=>n+s.stock-s.held,0);
const section='card p-4 md:p-6 min-w-0 space-y-4 text-sm';
type FormProps={children:ReactNode;title:string;cancel:()=>void;body:(data:FormData)=>object;invalid?:boolean};
function Editor({children,title,cancel,body,invalid,photos}:FormProps&{photos?:Photo[]}){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const lock=useRef(false);
  async function submit(form:HTMLFormElement){
    if(lock.current||invalid)return;
    lock.current=true;setBusy(true);setError('');
    try{
      const response=await save(body(new FormData(form)),photos);
      if(response.status===401){location.assign('/firebase-preview');return;}
      const result=await response.json();
      if(!response.ok){setError(messages[result.error]??'Chưa lưu được. Hãy kiểm tra lại.');return;}
      location.replace('/inventory?saved='+encodeURIComponent(result.id));
    }catch{setError('Chưa nhận được kết quả. Tải lại kho để kiểm tra trước khi thử lại.');}
    finally{lock.current=false;setBusy(false);}
  }
  return <form className={wrap+' max-w-4xl'} method="post" action="/api/firebase-preview/inventory"
    onSubmit={e=>{e.preventDefault();void submit(e.currentTarget);}}>
    <button disabled={busy} type="button" className="text-primary text-sm flex gap-2 items-center" onClick={cancel}><ArrowLeft size={16}/>Kho hàng</button>
    <h1 className="text-2xl font-semibold">{title}</h1>
    <fieldset className="min-w-0 space-y-4" disabled={busy}>{children}</fieldset>
    {error&&<p className="text-danger text-sm" role="alert">{error} <a className="underline" href="/inventory">Tải lại kho</a></p>}
    <div className="flex gap-3 justify-end">
      <button type="button" className="btn-outline btn-md" disabled={busy} onClick={cancel}>Hủy</button>
      <button type="submit" className="btn-primary btn-md disabled:opacity-50" disabled={busy||invalid}>{busy?'Đang lưu…':'Lưu thay đổi'}</button>
    </div>
  </form>;
}
function ShopForm({shop,provinces,cancel}:{shop:Shop;provinces:Place[];cancel:()=>void}){
  const [region,setRegion]=useState(shop.region);
  return <Editor title="Chỉnh sửa cửa hàng" cancel={cancel} invalid={!region.wardId}
    body={data=>({action:'shop',version:shop.version,region,name:data.get('name'),description:data.get('description')})}>
    <section className={section}>
      <label className="block">Tên cửa hàng<input name="name" defaultValue={shop.name} className={field} required maxLength={150}/></label>
      <label className="block">Giới thiệu công khai<textarea name="description" className={field} rows={4} maxLength={2000} defaultValue={shop.description}/></label>
      <h2 className="font-semibold">Khu vực lấy hàng</h2>
      <AreaSelect provinces={provinces} value={region} onChange={setRegion}/>
      <p className="text-ink-muted">Khu vực này dùng để tính phí vận chuyển cho các đơn mới.</p>
    </section>
  </Editor>;
}
type Entry={price:string;stock:string};
function ProductForm({initial,id,cancel,options}:{initial?:Product;id:string;cancel:()=>void;options:Options}){
  const [photos,setPhotos]=useState<Photo[]>(initial?.images??[]);
  const [groups,setGroups]=useState((initial?.variants??[]).map(v=>({value:v.value,options:v.options.join(', ')})));
  const [entries,setEntries]=useState(()=>new Map<string,Entry>(initial?.skus.map(s=>[s.value,{price:String(s.price),stock:String(s.stock)}])));
  const variants=groups.map(g=>({value:g.value.trim(),options:g.options.split(',').map(o=>o.trim())}));
  const values=valuesFor(variants);
  const blocked=initial?.skus.some(s=>s.held>0&&!values?.includes(s.value));
  const removed=initial?.skus.filter(s=>!values?.includes(s.value))??[];
  function change(v:string,k:keyof Entry,value:string){
    const rows=new Map(entries);
    rows.set(v,{price:'',stock:'',...entries.get(v),[k]:value});
    setEntries(rows);
  }
  return <Editor title={initial?'Chỉnh sửa sản phẩm':'Thêm sản phẩm'} photos={photos} cancel={cancel} invalid={!values||blocked}
    body={data=>({action:'product',id,version:initial?.version??null,name:data.get('name'),description:data.get('description'),
      categoryIds:data.getAll('categoryIds'),brandId:data.get('brandId')||null,
      attributes:data.getAll('attribute').map((name,i)=>({name,value:data.getAll('attributeValue')[i]})),
      weightGram:Number(data.get('weightGram')),status:data.get('status'),variants,
      skus:values?.map(value=>({value,price:Number(entries.get(value)?.price),stock:Number(entries.get(value)?.stock)}))})}>
    <section className={section}>
      <label className="block">Tên sản phẩm<input className={field} required name="name" maxLength={200} defaultValue={initial?.name}/></label>
      <label className="block">Mô tả<textarea className={field} required name="description" maxLength={5000} rows={4} defaultValue={initial?.description}/></label>
      <div className="grid sm:grid-cols-2 gap-3">
        <label>Khối lượng (g)<input type="number" name="weightGram" className={field} min={1} max={50000} required defaultValue={initial?.weightGram??500}/></label>
        <label>Trạng thái<select name="status" className={field} defaultValue={initial?.status??'DRAFT'}>
          <option value="DRAFT">Bản nháp</option><option value="ACTIVE">Đang bán</option><option value="INACTIVE">Ngừng bán</option>
        </select></label>
      </div>
    </section>
    <ProductDetails options={options} initial={initial} photos={photos} change={setPhotos}/>
    <section className={section}>
      <div className="flex justify-between items-center gap-3 flex-wrap">
        <h2 className="font-semibold text-base">Phân loại hàng</h2>
        {groups.length<3&&<button type="button" className="btn-outline btn-md" onClick={()=>setGroups([...groups,{value:'',options:''}])}><Plus size={16}/>Thêm nhóm</button>}
      </div>
      {groups.map((g,i)=><div key={i} className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[1fr_2fr_auto] gap-3 items-end">
        <label className="col-span-2 sm:col-span-1">Tên nhóm<input className={field} name={'group'+i} value={g.value} required maxLength={40} placeholder="Màu sắc"
          onChange={e=>setGroups(groups.map((r,n)=>n===i?{...r,value:e.target.value}:r))}/></label>
        <label>Lựa chọn cách nhau bằng dấu phẩy<input name={'options'+i} value={g.options} className={field} required placeholder="Xanh, Đỏ"
          onChange={e=>setGroups(groups.map((r,n)=>n===i?{...r,options:e.target.value}:r))}/></label>
        <button type="button" aria-label={'Xóa nhóm '+(i+1)} className="p-3 text-danger" onClick={()=>setGroups(groups.filter((_,n)=>n!==i))}><Trash2 size={18}/></button>
      </div>)}
      {!values&&<p className="text-danger" role="status">Điền đủ nhóm và lựa chọn, tránh trùng tên và giữ tối đa {maxSKUs} tổ hợp.</p>}
      {blocked?<p role="alert" className="text-danger">Phân loại đang giữ hàng cho đơn chưa thể bỏ.</p>:!!removed.length&&values&&
        <p className="text-danger break-words">Khi lưu, các phân loại sau sẽ ngừng bán và bị gỡ khỏi danh sách hiện tại. {removed.map(s=>s.value||'Mặc định').join(', ')}</p>}
      {values?.map((v,i)=>{
        const held=initial?.skus.find(s=>s.value===v)?.held??0;
        const entry=entries.get(v);
        return <div key={v} className="grid grid-cols-2 sm:grid-cols-[1fr_1fr_1fr] gap-3 items-center border-t pt-4">
          <div className="col-span-2 sm:col-span-1 break-words"><strong>{v||'Mặc định'}</strong>
            <p className="text-xs text-ink-muted mt-1">Đang giữ {held} · Có thể bán {Math.max(0,Number(entry?.stock||0)-held)}</p></div>
          <label>Giá bán (₫)<input name={'price'+i} className={field} type="number" inputMode="numeric" min={1} max={1000000000} required
            value={entry?.price??''} onChange={e=>change(v,'price',e.target.value)}/></label>
          <label>Tồn kho<input name={'stock'+i} className={field} type="number" inputMode="numeric" min={held} max={1000000} required
            value={entry?.stock??''} onChange={e=>change(v,'stock',e.target.value)}/></label>
        </div>;
      })}
    </section>
  </Editor>;
}
export function Inventory({shop,products,editable,provinces,options}:Props){
  const [edit,setEdit]=useState<{id:string;product?:Product}>();
  const [search,setSearch]=useState('');
  const [filter,setFilter]=useState('');
  const [saved,setSaved]=useState('');
  useEffect(()=>{
    const id=new URLSearchParams(location.search).get('saved');
    if(id){
      setSaved(id===shop.id?'Đã lưu thông tin cửa hàng.':products.some(p=>p.id===id)?'Đã lưu sản phẩm.':'');
      history.replaceState(history.state,'','/inventory');
    }
  },[products,shop.id]);
  const enter=(id:string,product?:Product)=>{setSaved('');setEdit({id,product});window.scrollTo(0,0);};
  const cancel=()=>setEdit(undefined);
  const shown=products.filter(p=>(!filter||p.status===filter)&&[p.name,...p.skus.map(s=>s.value)].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  if(edit?.id==='shop')return <ShopForm cancel={cancel} shop={shop} provinces={provinces}/>;
  if(edit)return <ProductForm cancel={cancel} initial={edit.product} id={edit.id} options={options}/>;
  return <div className={wrap}>
    {saved&&<p role="status" className="text-sm font-medium text-primary">{saved}</p>}
    <section className={section}>
      <div className="flex gap-3 justify-between items-center flex-wrap">
        <h1 className="flex min-w-0 gap-2 items-center text-xl font-semibold"><Store className="shrink-0 text-primary"/><span className="break-words min-w-0">{shop.name}</span></h1>
        {editable&&<button onClick={()=>enter('shop')} className="btn-outline btn-md"><Pencil size={15}/>Sửa cửa hàng</button>}
      </div>
      {shop.description&&<p className="text-ink-muted break-words whitespace-pre-line">{shop.description}</p>}
      {!editable&&<p role="status">Bạn chỉ có quyền xem kho hàng của shop này.</p>}
    </section>
    <div className="grid grid-cols-3 gap-3">{[
      ['Sản phẩm',products.length],['Đang bán',products.filter(p=>p.status==='ACTIVE'&&!restricted(p)&&total(p.skus)>0).length],
      ['Đang giữ',products.reduce((n,p)=>n+p.skus.reduce((a,s)=>a+s.held,0),0)]
    ].map(([label,n])=><div className="card p-3 md:p-5" key={label}><p className="text-xs text-ink-muted">{label}</p><strong className="block text-xl mt-1">{n}</strong></div>)}</div>
    <div className="flex items-center gap-3 flex-wrap">
      <h2 className="text-lg font-semibold mr-auto">Kho hàng</h2>
      {editable&&<button className="btn-primary btn-md" onClick={()=>enter(crypto.randomUUID())}><Plus size={17}/>Thêm sản phẩm</button>}
    </div>
    <div className="grid sm:grid-cols-[1fr_220px] gap-3">
      <input aria-label="Tìm trong kho" className={field} type="search" value={search} placeholder="Tìm tên sản phẩm hoặc phân loại" onChange={e=>setSearch(e.target.value)}/>
      <select aria-label="Lọc trạng thái" className={field} value={filter} onChange={e=>setFilter(e.target.value)}>
        <option value="">Tất cả trạng thái</option>{Object.entries(labels).map(([key,v])=><option key={key} value={key}>{v}</option>)}
      </select>
    </div>
    {!shown.length&&<p className={section}>{products.length?'Không tìm thấy sản phẩm phù hợp.':'Kho chưa có sản phẩm.'}</p>}
    {shown.map(p=>{
      const prices=p.skus.map(s=>s.price);
      const low=Math.min(...prices),high=Math.max(...prices);
      return <article key={p.id} className={section+' flex flex-wrap items-center gap-4 justify-between'}>
        <div className="min-w-0 flex items-start gap-3">
          {p.images[0]?.startsWith('/api/firebase-preview/product-image?id=')?
            <img className="size-16 rounded-lg object-contain" src={p.images[0]} alt=""/>:<Package className="shrink-0 text-primary mt-1"/>}
          <div className="min-w-0"><h3 className="font-semibold text-base break-words">{p.name}</h3>
            <p className="text-ink-muted mt-1">{restricted(p)?'Đang bị hạn chế':p.status==='ACTIVE'&&!total(p.skus)?'Hết hàng':labels[p.status]} · {p.skus.length} phân loại · Còn bán {total(p.skus)}</p>
            <p className="text-primary font-semibold mt-1">{prices.length?money(low)+(low===high?'':' – '+money(high)):'Chưa có giá'}</p>
          </div>
        </div>
        {editable&&!restricted(p)&&<button className="btn-outline btn-md" onClick={()=>enter(p.id,p)}>Chỉnh sửa</button>}
      </article>;
    })}
  </div>;
}
