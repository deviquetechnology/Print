import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Download, Printer, Copy, ExternalLink, ImageDown } from 'lucide-react';
import { api } from '../../lib/api';
import Spinner from '../../components/Spinner';

function loadImg(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}

// Draws an A4 poster (2480x3508 @300dpi) to a canvas and downloads PNG
async function downloadPoster(qr, shopName) {
  const W = 2480; const H = 3508;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, W, H);
  const g = x.createLinearGradient(0, 0, W, 900); g.addColorStop(0, '#1B55F5'); g.addColorStop(1, '#1736B6');
  x.fillStyle = g; x.fillRect(0, 0, W, 1000);
  x.fillStyle = '#ffffff'; x.textAlign = 'center';
  x.font = 'bold 150px "Plus Jakarta Sans", Inter, sans-serif'; x.fillText('Scan To Print', W / 2, 420);
  x.font = '600 80px Inter, sans-serif'; x.fillStyle = '#D9E8FF'; x.fillText('Upload From Your Phone · Get A Token', W / 2, 590);
  x.font = 'bold 110px "Plus Jakarta Sans", Inter, sans-serif'; x.fillStyle = '#ffffff';
  x.fillText(shopName.length > 28 ? `${shopName.slice(0, 27)}…` : shopName, W / 2, 820);
  x.fillStyle = '#ffffff'; x.shadowColor = 'rgba(27,85,245,.25)'; x.shadowBlur = 80;
  const box = 1700; const bx = (W - box) / 2; const by = 1150;
  x.beginPath(); x.roundRect(bx, by, box, box, 90); x.fill(); x.shadowBlur = 0;
  x.strokeStyle = '#BCD7FF'; x.lineWidth = 12; x.stroke();
  const img = await loadImg(qr.dataUrl);
  x.drawImage(img, bx + 110, by + 110, box - 220, box - 220);
  const steps = ['1. Scan QR', '2. Upload Files', '3. Tell Token At Counter'];
  x.font = 'bold 84px Inter, sans-serif'; x.fillStyle = '#0F1B3D';
  x.fillText(steps.join('    '), W / 2, 3060);
  x.font = '500 60px Inter, sans-serif'; x.fillStyle = '#4A5677';
  x.fillText('PDF · Photos · Word  —  Files Auto Delete For Your Privacy', W / 2, 3190);
  x.font = '600 52px Inter, sans-serif'; x.fillStyle = '#8A94AE';
  x.fillText('Powered By Devique Print · deviquetechnology.in', W / 2, 3400);
  const a = document.createElement('a'); a.href = c.toDataURL('image/png'); a.download = `${shopName.replace(/\W+/g, '-')}-qr-poster.png`; a.click();
}

export default function QrPage() {
  const [qr, setQr] = useState(null);
  useEffect(() => { api('/shop/qr', { auth: 'shop' }).then(setQr).catch((e) => toast.error(e.message)); }, []);
  if (!qr) return <Spinner full />;

  const dl = (href, name) => { const a = document.createElement('a'); a.href = href; a.download = name; a.click(); };
  const svgHref = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr.svg)}`;

  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="text-2xl font-extrabold">Shop QR & Poster</h1>
      <p className="text-sm text-ink-soft">Print This Poster And Stick It On Your Counter. Customers Scan And Upload.</p>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_380px]">
        {/* A4 poster preview (also what window.print() prints) */}
        <div className="print-area card mx-auto aspect-[1/1.414] w-full max-w-[520px] overflow-hidden">
          <div className="flex h-full flex-col">
            <div className="bg-gradient-to-br from-brand-600 to-brand-800 px-6 pb-8 pt-10 text-center text-white">
              <p className="font-display text-3xl font-extrabold sm:text-4xl">Scan To Print</p>
              <p className="mt-1 text-sm text-brand-100">Upload From Your Phone · Get A Token</p>
              <p className="mt-4 truncate font-display text-xl font-bold sm:text-2xl">{qr.shopName}</p>
            </div>
            <div className="flex flex-1 flex-col items-center justify-center px-8">
              <div className="rounded-[2rem] border-4 border-brand-100 bg-white p-4 shadow-lift">
                <img src={qr.dataUrl} alt="Shop QR" className="h-52 w-52 sm:h-64 sm:w-64" />
              </div>
              <p className="mt-6 text-center text-sm font-bold">1. Scan QR &nbsp; 2. Upload Files &nbsp; 3. Tell Token At Counter</p>
              <p className="mt-1 text-center text-xs text-ink-soft">PDF · Photos · Word — Files Auto Delete For Your Privacy</p>
            </div>
            <p className="pb-5 text-center text-[10px] text-ink-mute">Powered By Devique Print · deviquetechnology.in</p>
          </div>
        </div>

        <div className="space-y-4">
          <div className="card p-5">
            <p className="label">Your Upload Link</p>
            <div className="flex gap-2">
              <input readOnly value={qr.url} className="input text-xs" />
              <button type="button" className="btn-outline px-3" onClick={() => { navigator.clipboard.writeText(qr.url); toast.success('Link Copied'); }}><Copy size={16} /></button>
              <a href={qr.url} target="_blank" rel="noreferrer" className="btn-outline px-3"><ExternalLink size={16} /></a>
            </div>
          </div>
          <div className="card space-y-2.5 p-5">
            <button type="button" className="btn-primary w-full" onClick={() => window.print()}><Printer size={16} /> Print Poster (A4)</button>
            <button type="button" className="btn-soft w-full" onClick={() => downloadPoster(qr, qr.shopName).catch(() => toast.error('Could Not Create Poster'))}><ImageDown size={16} /> Download Poster PNG</button>
            <button type="button" className="btn-outline w-full" onClick={() => dl(qr.dataUrl, 'shop-qr.png')}><Download size={16} /> Download QR PNG</button>
            <button type="button" className="btn-outline w-full" onClick={() => dl(svgHref, 'shop-qr.svg')}><Download size={16} /> Download QR SVG (For Flex Printing)</button>
          </div>
        </div>
      </div>
    </div>
  );
}
