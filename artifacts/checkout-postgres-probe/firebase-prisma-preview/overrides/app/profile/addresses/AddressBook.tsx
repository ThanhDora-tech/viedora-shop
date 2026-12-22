'use client';
import {useRef,useState} from 'react';
import {MapPin,Plus} from 'lucide-react';
import {request,explain,wrap,field} from '../../cart/shop';
import {AreaSelect,type Region,type Place} from '../../payment/AreaSelect';

export type SavedAddress={id:string;version:number;isDefault:boolean;name:string;phone:string;street:string;region:Region;full:string};
const empty={provinceId:0,districtId:0,wardId:0};
export function AddressBook({initial,provinces}:{initial:SavedAddress[];provinces:Place[]}){
  const [rows,setRows]=useState(initial);
  const [editor,setEditor]=useState<{id:string;row?:SavedAddress}>();
  const [region,setRegion]=useState(empty);
  const [error,setError]=useState('');
  const [status,setStatus]=useState('');
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  function open(row?:SavedAddress){
    setEditor({id:row?.id??crypto.randomUUID(),row});
    setRegion(row?.region??empty);
    setStatus('');setError('');
    window.scrollTo(0,0);
  }
  async function change(command:object,message:string){
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');setStatus('');
    try{
      setRows(await request(command,'addresses'));
      setEditor(undefined);setStatus(message);
    }catch(e){setError(explain(e));}
    finally{setBusy(false);lock.current=false;}
  }
  function save(form:HTMLFormElement){
    if(!editor||!region.wardId)return;
    const data=new FormData(form);
    void change({id:editor.id,...(editor.row?{action:'edit',version:editor.row.version}:{action:'create'}),
      name:data.get('name'),phone:data.get('phone'),street:data.get('street'),region},'Đã lưu địa chỉ.');
  }
  return <div className={wrap+' max-w-3xl'}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-semibold">Sổ địa chỉ</h1>
      {!editor&&<button disabled={busy} className="btn-primary btn-md" onClick={()=>open()}><Plus size={18}/>Thêm địa chỉ</button>}
    </div>
    {error&&<p role="alert" className="text-danger">{error}</p>}
    {status&&<p role="status" className="text-sm">{status}</p>}
    {editor?<form key={editor.id} onSubmit={e=>{e.preventDefault();save(e.currentTarget);}}>
      <fieldset disabled={busy} className="card p-5 space-y-4 text-sm min-w-0">
        <h2 className="font-semibold text-base">{editor.row?'Chỉnh sửa địa chỉ':'Thêm địa chỉ'}</h2>
        <div className="grid sm:grid-cols-2 gap-3">
          <label>Họ và tên<input name="name" className={field} defaultValue={editor.row?.name} required maxLength={100} autoComplete="name"/></label>
          <label>Số điện thoại<input name="phone" className={field} defaultValue={editor.row?.phone} type="tel" autoComplete="tel"
            pattern="(0|[+]84)[0-9]{9}" title="Nhập 10 chữ số bắt đầu bằng 0 hoặc dùng mã +84" required/></label>
        </div>
        <AreaSelect provinces={provinces} value={region} onChange={setRegion}/>
        <label className="block">Số nhà, tên đường<input name="street" className={field} defaultValue={editor.row?.street}
          required maxLength={400} autoComplete="street-address"/></label>
        <div className="flex gap-3 flex-wrap">
          <button className="btn-primary btn-md disabled:opacity-50" disabled={!region.wardId}>{busy?'Đang lưu…':'Lưu địa chỉ'}</button>
          <button className="btn-outline btn-md" type="button" onClick={()=>{setEditor(undefined);setError('');}}>Hủy</button>
        </div>
      </fieldset>
    </form>:rows.length?rows.map(row=>{
      const ref={id:row.id,version:row.version};
      return <article className="card p-5 space-y-3 break-words" key={row.id}>
        <h2 className="font-semibold"><MapPin size={18} className="inline text-primary"/> {row.name}
          {row.isDefault&&<span className="ml-2 rounded-md bg-surface-muted p-1 text-xs text-primary">Mặc định</span>}</h2>
        <p className="text-sm">{row.phone}</p><p className="text-sm text-ink-muted">{row.full}</p>
        <fieldset disabled={busy} className="flex flex-wrap gap-4 text-sm text-primary">
          <button onClick={()=>open(row)}>Chỉnh sửa</button>
          {!row.isDefault&&<button onClick={()=>change({...ref,action:'default'},'Đã đổi địa chỉ mặc định.')}>Đặt mặc định</button>}
          <button className="text-danger" onClick={()=>{if(confirm('Xóa địa chỉ này khỏi sổ?'))void change({...ref,action:'delete'},'Đã xóa địa chỉ.');}}>Xóa</button>
        </fieldset>
      </article>;
    }):<p className="card p-5 text-sm">Thêm địa chỉ đầu tiên để dùng làm địa chỉ mặc định khi thanh toán.</p>}
    <a href="/cart" className="inline-block text-primary text-sm">← Giỏ hàng</a>
  </div>;
}
