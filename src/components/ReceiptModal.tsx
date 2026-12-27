import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, Eye, FileText, Printer, ShieldCheck, X, XCircle } from 'lucide-react';
import { downloadOfficialReceiptPng } from '../lib/receiptDownload';
import { formatDate, inferMediaKind, isSafeUrl } from '../lib/utils';
import type { AppLang, Donation } from '../types/models';
import { useApp } from './AppContext';
import { MediaDownloadButton, MediaImage, MediaPreviewModal, type PreviewAsset } from './MediaPreview';

interface ReceiptModalProps {
  donation: Donation | null;
  lang: AppLang;
  onClose: () => void;
}

export function buildReceiptPageUrl(d: Donation, download = false, includeMobile = false): string {
  const q = new URLSearchParams({
    receiptNumber: d.receiptNumber,
    kind: d.kind,
    donorName: d.donorName,
    address: d.address || '',
    mobile: includeMobile ? d.mobile || '' : '',
    amount: String(d.amount),
    status: d.status,
    paymentMethod: d.paymentMethod,
    date: (d.createdAt || '').slice(0, 10),
    ...(d.verifiedBy ? { verifiedBy: d.verifiedBy } : {}),
  });
  if (download) q.set('download', '1');
  return `/api/payments/receipt?${q.toString()}`;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({ donation, lang, onClose }) => {
  const { isAdmin } = useApp();
  const [previewAsset, setPreviewAsset] = useState<PreviewAsset | null>(null);
  const isApproved = donation?.status === 'successful';

  // Temporarily allow browser Print/PDF strictly while viewing an Admin-approved official receipt
  useEffect(() => {
    if (typeof document === 'undefined' || !donation || !isApproved) return;
    document.body.setAttribute('data-allow-receipt-print', 'true');
    return () => {
      document.body.removeAttribute('data-allow-receipt-print');
    };
  }, [donation, isApproved]);

  if (!donation) return null;

  const isTithing = donation.kind === 'tithing';
  const isPending = donation.status === 'pending';
  const isRejected = donation.status === 'rejected' || donation.status === 'failed';
  const proofKind = donation.proofUrl ? inferMediaKind(undefined, undefined, donation.proofUrl) : 'file';

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="receipt-print-area w-full max-w-lg rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-5 border-b border-[#EFECE6] dark:border-[#262B32] flex items-start justify-between gap-3 bg-[#FAF9F7] dark:bg-[#15181C]">
          <div>
            <div className="text-xs font-semibold text-[#1E3A5F] dark:text-[#C59D5F] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4" />
              {lang === 'hi' ? 'सेमरिया चर्च मिनिस्ट्री' : 'Semariya Church Ministry'}
            </div>
            <h3 className="font-display text-xl font-bold text-[#181B20] dark:text-white mt-0.5">
              {isTithing
                ? lang === 'hi' ? 'दशमांश रसीद' : 'Tithe Receipt'
                : lang === 'hi' ? 'दान रसीद' : 'Donation Receipt'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="receipt-no-print p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-[#242932] cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto text-xs">
          {/* Status Banner */}
          {isPending && (
            <div className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 space-y-1">
              <div className="flex items-center gap-2 font-semibold text-xs">
                <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>
                  {lang === 'hi'
                    ? 'सत्यापन लंबित'
                    : 'Pending Admin Verification'}
                </span>
              </div>
              <p className="text-[11px] leading-relaxed pl-6">
                {lang === 'hi'
                  ? 'यह रसीद अभी ड्राफ्ट स्थिति में है। एडमिन द्वारा आपके भुगतान प्रमाण / स्क्रीनशॉट के सत्यापन एवं स्वीकृति के बाद ही आधिकारिक मुहर वाली रसीद जनरेट और डाउनलोड होगी।'
                  : 'This receipt is pending verification. The official receipt with church seal will be generated and downloadable only after Admin verifies and approves the payment proof.'}
              </p>
            </div>
          )}

          {isApproved && (
            <div className="p-3 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>
                  {lang === 'hi'
                    ? 'सत्यापित एवं स्वीकृत रसीद'
                    : 'Verified & Approved Official Receipt'}
                </span>
              </div>
              {donation.verifiedBy && (
                <span className="text-[10px] font-mono bg-white dark:bg-[#121417] px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-900">
                  {lang === 'hi' ? `द्वारा: ${donation.verifiedBy}` : `By: ${donation.verifiedBy}`}
                </span>
              )}
            </div>
          )}

          {isRejected && (
            <div className="p-3 rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200 flex items-center gap-2">
              <XCircle className="w-4 h-4 text-red-600 shrink-0" />
              <div>
                <div className="font-semibold">{lang === 'hi' ? 'अस्वीकृत प्रविष्टि' : 'Payment Rejected'}</div>
                {donation.notes && <div className="text-[11px] mt-0.5">{donation.notes}</div>}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between p-3 rounded-xl bg-[#F4F6F9] dark:bg-[#121417]">
            <div>
              <div className="text-[#78808E]">{lang === 'hi' ? 'रसीद संख्या' : 'Receipt Number'}</div>
              <div className="font-mono font-bold text-sm text-[#1E3A5F] dark:text-[#E5CFA3]">
                {donation.receiptNumber}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[#78808E]">{lang === 'hi' ? 'तारीख' : 'Date'}</div>
              <div className="font-medium">{formatDate(donation.createdAt)}</div>
            </div>
          </div>

          <div className="divide-y divide-[#EFECE6] dark:divide-[#262B32] border border-[#EFECE6] dark:border-[#262B32] rounded-xl px-4">
            <div className="py-2.5 flex justify-between gap-3">
              <span className="text-[#78808E]">{lang === 'hi' ? 'श्रेणी' : 'Category'}</span>
              <span className="font-semibold">
                {isTithing
                  ? lang === 'hi' ? 'दशमांश' : 'Tithe'
                  : lang === 'hi' ? 'दान' : 'Donation'}
              </span>
            </div>
            <div className="py-2.5 flex justify-between gap-3">
              <span className="text-[#78808E]">{lang === 'hi' ? 'दाता का नाम' : 'Donor Name'}</span>
              <span className="font-semibold text-right">{donation.donorName}</span>
            </div>
            {isAdmin && donation.mobile && (
              <div className="py-2.5 flex justify-between gap-3">
                <span className="text-[#78808E]">{lang === 'hi' ? 'मोबाइल' : 'Mobile'}</span>
                <span className="font-mono">{donation.mobile}</span>
              </div>
            )}
            {donation.address && (
              <div className="py-2.5 flex justify-between gap-3">
                <span className="text-[#78808E]">{lang === 'hi' ? 'पता' : 'Address'}</span>
                <span className="text-right">{donation.address}</span>
              </div>
            )}
            <div className="py-2.5 flex justify-between gap-3 items-center">
              <span className="text-[#78808E]">{lang === 'hi' ? 'राशि' : 'Amount'}</span>
              <span className="text-lg font-bold font-mono text-[#1E3A5F] dark:text-[#C59D5F]">
                ₹ {Number(donation.amount || 0).toLocaleString('en-IN')}
              </span>
            </div>
            <div className="py-2.5 flex justify-between gap-3">
              <span className="text-[#78808E]">{lang === 'hi' ? 'भुगतान माध्यम' : 'Payment Method'}</span>
              <span className="font-medium">
                {donation.paymentMethod === 'bank_transfer'
                  ? lang === 'hi' ? 'बैंक ट्रांसफर' : 'Bank Transfer'
                  : donation.paymentMethod === 'razorpay'
                  ? lang === 'hi' ? 'रेज़रपे' : 'Razorpay'
                  : lang === 'hi' ? 'UPI / QR पेमेंट' : 'UPI / QR Payment'}
              </span>
            </div>
            <div className="py-2.5 flex justify-between gap-3">
              <span className="text-[#78808E]">{lang === 'hi' ? 'सत्यापन स्थिति' : 'Verification Status'}</span>
              <span
                className={`font-semibold ${
                  isApproved
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : isRejected
                    ? 'text-red-700 dark:text-red-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {isApproved
                  ? lang === 'hi' ? 'सत्यापित एवं स्वीकृत' : 'Approved'
                  : isRejected
                  ? lang === 'hi' ? 'अस्वीकृत' : 'Rejected'
                  : lang === 'hi' ? 'सत्यापन लंबित' : 'Pending Verification'}
              </span>
            </div>
          </div>

          {donation.proofUrl && isSafeUrl(donation.proofUrl) && (
            <div className="p-3 rounded-xl bg-[#FAF9F7] dark:bg-[#121417] border border-[#EFECE6] dark:border-[#262B32] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-[#5B6270] dark:text-slate-300">
                  {lang === 'hi' ? 'भुगतान प्रमाण स्क्रीनशॉट' : 'Payment Screenshot / Proof'}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setPreviewAsset({
                      url: donation.proofUrl!,
                      name: `${donation.receiptNumber}-proof`,
                      kind: proofKind,
                    })
                  }
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1E3A5F] dark:text-[#C59D5F] hover:underline cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  {lang === 'hi' ? 'बड़ा देखें' : 'Full Preview'}
                </button>
              </div>
              {proofKind === 'image' ? (
                <MediaImage
                  url={donation.proofUrl}
                  alt="Payment proof"
                  onClick={() =>
                    setPreviewAsset({
                      url: donation.proofUrl!,
                      name: `${donation.receiptNumber}-proof`,
                      kind: 'image',
                    })
                  }
                  className="max-h-48 rounded-lg object-contain bg-white mx-auto border border-[#EFECE6] dark:border-[#262B32] cursor-pointer"
                />
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    setPreviewAsset({
                      url: donation.proofUrl!,
                      name: `${donation.receiptNumber}-proof.pdf`,
                      kind: proofKind,
                    })
                  }
                  className="w-full py-4 rounded-lg border border-dashed border-[#D9D3C7] dark:border-[#2E343C] bg-white dark:bg-[#191C20] flex flex-col items-center justify-center gap-1.5 text-[#1E3A5F] dark:text-[#C59D5F] cursor-pointer hover:border-[#1E3A5F]"
                >
                  <FileText className="w-6 h-6" />
                  <span className="text-xs font-medium">
                    {lang === 'hi' ? 'दस्तावेज़ / PDF पूर्वावलोकन खोलें' : 'Open Document / PDF Preview'}
                  </span>
                </button>
              )}
              {isAdmin && (
                <div className="text-center pt-1">
                  <MediaDownloadButton
                    url={donation.proofUrl}
                    filename={`${donation.receiptNumber}-proof`}
                    label={lang === 'hi' ? 'प्रमाण फ़ाइल डाउनलोड करें' : 'Download Proof File'}
                    className="inline-flex items-center gap-1.5 text-xs text-[#1E3A5F] dark:text-[#C59D5F] font-medium hover:underline"
                  />
                </div>
              )}
            </div>
          )}

          <p className="text-[11px] text-[#78808E] text-center pt-1">
            {isApproved
              ? lang === 'hi'
                ? 'यह सेमरिया चर्च मिनिस्ट्री की आधिकारिक डिजिटल रसीद है। परमेश्वर आपको आशीष दे।'
                : 'Official verified digital receipt from Semariya Church Ministry. God bless you.'
              : lang === 'hi'
              ? 'एडमिन सत्यापन के बाद ही आधिकारिक मुहर युक्त रसीद डाउनलोड योग्य होगी।'
              : 'Official receipt will be available for download only after Admin verification.'}
          </p>
        </div>

        <div className="receipt-no-print p-4 border-t border-[#EFECE6] dark:border-[#262B32] flex flex-wrap items-center justify-end gap-2 bg-[#FAF9F7] dark:bg-[#15181C]">
          {isApproved ? (
            <>
              <button
                type="button"
                onClick={() => downloadOfficialReceiptPng(donation, lang, { includeMobile: isAdmin })}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {lang === 'hi' ? 'रसीद डाउनलोड (PNG)' : 'Download Receipt (PNG)'}
              </button>
              <a
                href={buildReceiptPageUrl(donation, true, isAdmin)}
                download={`receipt-${donation.receiptNumber}.html`}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-medium hover:bg-slate-100 dark:hover:bg-[#1F242C] text-[#181B20] dark:text-white cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                {lang === 'hi' ? 'HTML' : 'HTML'}
              </a>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1E3A5F] hover:bg-[#142944] text-white text-xs font-medium cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                {lang === 'hi' ? 'प्रिंट / PDF' : 'Print / PDF'}
              </button>
            </>
          ) : (
            <div className="text-xs text-amber-700 dark:text-amber-400 font-medium px-2 py-1">
              {lang === 'hi'
                ? '🔒 रसीद केवल एडमिन द्वारा स्वीकृत होने के बाद डाउनलोड होगी'
                : '🔒 Receipt will be downloadable once approved by Admin'}
            </div>
          )}
        </div>
      </div>

      <MediaPreviewModal
        asset={previewAsset}
        lang={lang}
        onClose={() => setPreviewAsset(null)}
      />
    </div>
  );
};
