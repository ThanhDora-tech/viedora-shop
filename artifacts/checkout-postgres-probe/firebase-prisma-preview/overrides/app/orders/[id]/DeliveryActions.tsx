'use client';

import { useState } from 'react';

const steps = {
  PENDING: ['CONFIRMED', 'Xác nhận đơn'],
  CONFIRMED: ['SHIPPING', 'Bắt đầu giao hàng'],
  SHIPPING: ['COMPLETED', 'Xác nhận đã giao'],
} as const;

export function DeliveryActions({id,status,cod,takeover}:{id:string;status:string;cod:boolean;takeover?:boolean}) {
  const [reason,setReason]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const step=steps[status as keyof typeof steps];
  if (!step) return null;
  const collecting=cod && status==='SHIPPING';
  const label=collecting?'Xác nhận đã giao và thu COD':step[1];
  async function advance() {
    if (busy || !window.confirm(label+'? '+(status==='PENDING'?'':'Không giao hàng thật. ')+(collecting?'Không phát sinh giao dịch thật.':''))) return;
    setBusy(true);
    setError(false);
    try {
      const response=await fetch('/api/firebase-preview/operation',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({operation:'delivery',orderId:id,status:step[0],...(takeover?{reason:reason.trim()}:{})}),
      });
      if (!response.ok) throw new Error();
      window.location.reload();
    } catch {
      setBusy(false);
      setError(true);
    }
  }
  return <div className="flex flex-wrap items-center gap-3">
    {takeover&&<label className="text-sm">Lý do tiếp quản đơn của shop đang tạm khóa
      <input name="reason" className="block w-full border rounded px-3 py-2" required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>}
    <button type="button" disabled={busy||!!takeover&&!reason.trim()} className="btn-primary btn-md disabled:opacity-50" onClick={advance}>
      {busy?'Đang xử lý…':label}
    </button>
    {error && <span role="alert" className="text-red-700 text-sm">Chưa cập nhật được đơn. Hãy tải lại để kiểm tra trạng thái và quyền xử lý.</span>}
  </div>;
}
