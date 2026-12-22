'use client';
import { useState } from 'react';

export function CancelPaidOrder({ id, online=false }: { id: string; online?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return <div>
    <button className="btn-outline btn-md" disabled={busy} onClick={async () => {
      if (!window.confirm(online?'Hủy đơn này và gửi yêu cầu hoàn tiền? Các đơn khác trong lượt mua vẫn được giữ.':'Hủy đơn này? Các đơn khác trong lượt mua vẫn được giữ.')) return;
      setBusy(true);
      try {
        const result = await fetch('/api/firebase-preview/fulfillment', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ intent: 'cancel-order', orderId: id }),
        });
        if (!result.ok) throw new Error();
        window.location.reload();
      } catch {
        setFailed(true);
        setBusy(false);
      }
    }}>{busy ? 'Đang xử lý…' : online ? 'Hủy đơn và yêu cầu hoàn tiền' : 'Hủy đơn'}</button>
    {failed && <p role="alert">Chưa hủy được đơn. Vui lòng tải lại trang để kiểm tra trạng thái.</p>}
  </div>;
}
