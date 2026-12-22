'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

export type Review = {
  id: string;
  amount: number;
  version: number;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
};

export type Decision = {
  id: string;
  expectedVersion: number;
  status: Review['status'];
  reopenReason?: string;
};

export function RefundReview({ review, decide }: {
  review: Review;
  decide?: (input: Decision) => Promise<boolean>;
}) {
  const router = useRouter();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const reopening = review.status === 'REJECTED';

  useEffect(() => {
    if (decide || review.status !== 'APPROVED') return;
    const controller = new AbortController();
    // Recover an interrupted Preview delivery using only the persisted command.
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch('/api/firebase-preview/operation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            operation: 'refund-reconcile', id: review.id, expectedVersion: review.version,
          }),
        });
        if (!response.ok || !(await response.json()).accepted) throw new Error();
        window.location.reload();
      } catch {
        if (!controller.signal.aborted) {
          setError('Chưa nhận được biên nhận. Hãy tải lại trang để đối soát cùng lệnh hoàn tiền.');
        }
      }
    }, 2500);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [decide, review.id, review.status, review.version]);

  async function submit(status: Decision['status']) {
    if (busy || (reopening && !reason.trim())) return;
    setBusy(true);
    setError('');
    const input = {
      id: review.id, expectedVersion: review.version, status,
      ...(reopening ? { reopenReason: reason.trim() } : {}),
    };
    try {
      const ok = decide ? await decide(input) : (await fetch('/api/firebase-preview/operation', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operation: 'refund', ...input }),
      })).ok;
      if (!ok) throw new Error();
      if (decide) router.refresh();
      else window.location.reload();
    } catch {
      setError('Chưa cập nhật được hồ sơ. Hãy tải lại trang để kiểm tra trạng thái và quyền xử lý.');
      setBusy(false);
    }
  }

  return (
    <section className="card p-5 space-y-3" aria-label="Xử lý hoàn tiền">
      <h2 className="font-semibold text-ink">Yêu cầu hoàn tiền · {review.amount.toLocaleString('vi-VN')} đ</h2>
      <p className="text-xs text-ink-muted break-all">Mã hồ sơ {review.id}</p>
      {review.status === 'APPROVED' ? (
        <p role="status" className="text-sm text-amber-700">Đã duyệt, đang chờ biên nhận hoàn tiền.</p>
      ) : reopening ? (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit('PENDING'); }}>
          <p className="text-sm text-amber-700">Bị từ chối, chờ xử lý</p>
          <label className="block text-sm font-medium">
            Lý do mở lại (bắt buộc)
            <textarea required maxLength={500} rows={3} disabled={busy}
              className="block mt-2 w-full rounded-lg border border-slate-300 p-3 text-sm"
              value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <button type="submit" disabled={busy || !reason.trim()} className="btn-primary btn-md disabled:opacity-50">
            Mở lại hồ sơ
          </button>
        </form>
      ) : (
        <div className="flex flex-wrap gap-3">
          <button type="button" disabled={busy} className="btn-primary btn-md" onClick={() => submit('APPROVED')}>Duyệt yêu cầu</button>
          <button type="button" disabled={busy} className="btn-outline btn-md" onClick={() => submit('REJECTED')}>Từ chối</button>
        </div>
      )}
      {busy && <p role="status" className="text-sm">Đang cập nhật…</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </section>
  );
}
