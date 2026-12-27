import { formatDate } from './utils';
import type { Donation } from '../types/models';

/**
 * Generates and downloads an official high-resolution PNG receipt for an Admin-approved
 * Dan (Donation) or Dashvansh (Tithe). Works offline, inside iframes, and on all mobile browsers.
 */
export function downloadOfficialReceiptPng(
  donation: Donation,
  lang: 'hi' | 'en',
  options?: { includeMobile?: boolean },
): boolean {
  if (donation.status !== 'successful') return false;
  if (typeof document === 'undefined') return false;

  const width = 1080;
  const height = 1380;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  const isTithing = donation.kind === 'tithing';
  const amountText = `₹ ${Number(donation.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
  const methodLabel =
    donation.paymentMethod === 'bank_transfer'
      ? lang === 'hi' ? 'बैंक ट्रांसफर (NEFT/IMPS/RTGS)' : 'Bank Transfer (NEFT/IMPS/RTGS)'
      : donation.paymentMethod === 'razorpay'
        ? 'Razorpay'
        : 'UPI / QR Payment';

  // Background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  // Outer Navy Frame + Inner Gold Frame
  ctx.strokeStyle = '#1E3A5F';
  ctx.lineWidth = 14;
  ctx.strokeRect(24, 24, width - 48, height - 48);
  ctx.strokeStyle = '#C59D5F';
  ctx.lineWidth = 4;
  ctx.strokeRect(46, 46, width - 92, height - 92);

  // Header Banner
  ctx.fillStyle = '#1E3A5F';
  ctx.fillRect(46, 46, width - 92, 210);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#F4DDA8';
  ctx.font = 'bold 24px system-ui, -apple-system, sans-serif';
  ctx.fillText('OFFICIAL VERIFIED RECEIPT · आधिकारिक सत्यापित रसीद', width / 2, 108);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 46px Georgia, serif';
  ctx.fillText('Semariya Church Ministry', width / 2, 168);

  ctx.fillStyle = '#E5E7EB';
  ctx.font = 'bold 28px "Noto Sans Devanagari", system-ui, sans-serif';
  ctx.fillText(
    isTithing
      ? 'सेमरिया चर्च मिनिस्ट्री — दशमांश रसीद (Dashvansh Receipt)'
      : 'सेमरिया चर्च मिनिस्ट्री — दान रसीद (Donation Receipt)',
    width / 2,
    220,
  );

  // Status Pill
  ctx.fillStyle = '#DCFCE7';
  ctx.strokeStyle = '#22C55E';
  ctx.lineWidth = 3;
  const badgeW = 460;
  const badgeH = 54;
  const badgeX = (width - badgeW) / 2;
  const badgeY = 286;
  ctx.beginPath();
  ctx.roundRect(badgeX, badgeY, badgeW, badgeH, 27);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#166534';
  ctx.font = 'bold 24px system-ui, -apple-system, sans-serif';
  ctx.fillText('✓ सत्यापित एवं स्वीकृत (Approved)', width / 2, badgeY + 36);

  // Receipt Meta Box
  ctx.fillStyle = '#F4F6F9';
  ctx.fillRect(88, 372, width - 176, 104);
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.strokeRect(88, 372, width - 176, 104);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748B';
  ctx.font = 'bold 20px system-ui, sans-serif';
  ctx.fillText(lang === 'hi' ? 'रसीद क्रमांक / RECEIPT NO.' : 'RECEIPT NUMBER', 118, 410);
  ctx.fillStyle = '#1E3A5F';
  ctx.font = 'bold 30px monospace';
  ctx.fillText(donation.receiptNumber || 'N/A', 118, 452);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#64748B';
  ctx.font = 'bold 20px system-ui, sans-serif';
  ctx.fillText(lang === 'hi' ? 'तारीख / DATE' : 'DATE', width - 118, 410);
  ctx.fillStyle = '#1E293B';
  ctx.font = 'bold 28px system-ui, sans-serif';
  ctx.fillText(formatDate(donation.createdAt), width - 118, 452);

  // Details Rows
  const rows: { label: string; value: string; highlight?: boolean; mono?: boolean }[] = [
    {
      label: lang === 'hi' ? 'श्रेणी / Category' : 'Category',
      value: isTithing
        ? 'दशमांश / Dashvansh (Tithe)'
        : 'दान / Dan (Donation)',
    },
    {
      label: lang === 'hi' ? 'दाता का नाम / Donor Name' : 'Donor Name',
      value: donation.donorName || '-',
    },
    ...(options?.includeMobile && donation.mobile
      ? [
          {
            label: lang === 'hi' ? 'मोबाइल / Mobile' : 'Mobile',
            value: donation.mobile,
            mono: true,
          },
        ]
      : []),
    {
      label: lang === 'hi' ? 'पता / Address' : 'Address',
      value: (donation.address || '-').slice(0, 62),
    },
    {
      label: lang === 'hi' ? 'भुगतान माध्यम / Method' : 'Payment Method',
      value: methodLabel,
    },
    {
      label: lang === 'hi' ? 'सत्यापित द्वारा / Verified By' : 'Verified By',
      value: donation.verifiedBy || 'Admin',
    },
    {
      label: lang === 'hi' ? 'प्राप्त राशि / Amount' : 'Amount Received',
      value: amountText,
      highlight: true,
      mono: true,
    },
  ];

  let y = 528;
  rows.forEach((row) => {
    if (row.highlight) {
      ctx.fillStyle = '#EEF4FB';
      ctx.fillRect(88, y - 34, width - 176, 86);
      ctx.strokeStyle = '#1E3A5F';
      ctx.lineWidth = 2;
      ctx.strokeRect(88, y - 34, width - 176, 86);
    }

    ctx.textAlign = 'left';
    ctx.fillStyle = row.highlight ? '#1E3A5F' : '#64748B';
    ctx.font = row.highlight ? 'bold 26px system-ui, sans-serif' : '24px system-ui, sans-serif';
    ctx.fillText(row.label, 110, y + (row.highlight ? 18 : 6));

    ctx.textAlign = 'right';
    ctx.fillStyle = row.highlight ? '#1E3A5F' : '#0F172A';
    ctx.font = row.highlight
      ? 'bold 42px monospace'
      : row.mono
        ? 'bold 24px monospace'
        : 'bold 26px system-ui, sans-serif';
    ctx.fillText(row.value, width - 110, y + (row.highlight ? 20 : 6));

    if (!row.highlight) {
      ctx.strokeStyle = '#E5E7EB';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(88, y + 32);
      ctx.lineTo(width - 88, y + 32);
      ctx.stroke();
    }
    y += row.highlight ? 104 : 76;
  });

  // Official Church Seal Box
  ctx.fillStyle = '#F0FDF4';
  ctx.strokeStyle = '#16A34A';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([10, 6]);
  ctx.strokeRect(88, 1170, width - 176, 88);
  ctx.setLineDash([]);
  ctx.fillRect(90, 1172, width - 180, 84);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#166534';
  ctx.font = 'bold 24px system-ui, sans-serif';
  ctx.fillText('✓ सेमरिया चर्च मिनिस्ट्री द्वारा सत्यापित एवं अधिकृत डिजिटल रसीद', width / 2, 1210);
  ctx.font = '20px system-ui, sans-serif';
  ctx.fillText('Official Verified Digital Receipt · Semariya Church Ministry', width / 2, 1242);

  // Blessing Footer
  ctx.fillStyle = '#64748B';
  ctx.font = 'italic 22px system-ui, sans-serif';
  ctx.fillText('परमेश्वर आपको बहुत आशीष दे। · May God bless you abundantly.', width / 2, 1300);

  const safeNum = (donation.receiptNumber || 'receipt').replace(/[^a-zA-Z0-9_-]/g, '');
  const dataUrl = canvas.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `receipt-${safeNum}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  return true;
}
