import { useEffect, useRef, useState } from "react";
import { useLocation, useOutletContext } from "react-router-dom";
import { useShopAuth } from "../../lib/auth";
import toast from "react-hot-toast";
import { IndianRupee, Printer, Trash2, Upload, Plus, Layers } from "lucide-react";
import { api, assetUrl } from "../../lib/api";
import { inr } from "../../lib/format";
import { RATE_KEYS, RATE_SIZES, SERVICE_PRESETS } from "../../lib/pricing";
import { PRINT_DEFAULTS, printSummary } from "../../lib/printFormat";
import PasswordForm from "../../components/PasswordForm";
import PrintSettingsFields from "../../components/PrintSettingsFields";
import Spinner from "../../components/Spinner";
import { Toggle } from "../admin/ui";

const emptyRates = () =>
  Object.fromEntries(
    RATE_SIZES.map((s) => [
      s,
      Object.fromEntries(RATE_KEYS.map(([k]) => [k, 0])),
    ]),
  );

const PM_DEFAULT = { upiApp: true, qr: true, shopQr: true, cash: true };

function RateInput({ value, onChange }) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-2.5 top-2.5 text-xs text-ink-mute">
        ₹
      </span>
      <input
        type="number"
        min={0}
        max={10000}
        step="0.25"
        inputMode="decimal"
        className="input w-full min-w-[78px] py-2 pl-6 pr-2 text-right"
        value={value === 0 ? "" : value}
        placeholder="0"
        onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))}
      />
    </div>
  );
}

const newKey = () => `custom-${Math.random().toString(36).slice(2, 8)}`;

/** Services catalogue: lamination, binding, spiral, photo prints, passport photos + the shop's own */
function ServicesEditor({ services, onChange }) {
  const list = services || [];
  const set = (i, patch) => onChange(list.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const missing = SERVICE_PRESETS.filter((p) => !list.some((s) => s.key === p.key));
  return (
    <div className="mt-6 border-t border-slate-100 pt-5">
      <div className="mb-1 flex items-center gap-2">
        <Layers size={17} className="text-brand-600" />
        <h3 className="font-bold">Services & Rates</h3>
      </div>
      <p className="mb-3 text-xs text-ink-mute">
        Customers Can Add These To Their Order On The Upload Page. Only Services That Are On And Have A Price Are Shown. Price = Qty × Rate.
      </p>
      {list.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="table-head">
                <th className="py-2 pr-2">Service</th>
                <th className="px-1 py-2">Unit</th>
                <th className="px-1 py-2 text-right">Rate</th>
                <th className="px-1 py-2 text-center">Show</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((s, i) => (
                <tr key={s.key}>
                  <td className="py-1.5 pr-2"><input className="input py-2" maxLength={60} value={s.name} onChange={(e) => set(i, { name: e.target.value })} placeholder="Service Name" /></td>
                  <td className="px-1 py-1.5"><input className="input py-2" maxLength={30} value={s.unit || ""} onChange={(e) => set(i, { unit: e.target.value })} placeholder="Per Sheet" /></td>
                  <td className="w-28 px-1 py-1.5"><RateInput value={Number(s.price) || 0} onChange={(v) => set(i, { price: v })} /></td>
                  <td className="px-1 py-1.5 text-center"><div className="inline-flex"><Toggle checked={s.active !== false} onChange={(v) => set(i, { active: v })} /></div></td>
                  <td className="py-1.5 pl-1 text-right">
                    <button type="button" className="rounded-lg p-2 text-ink-mute hover:bg-red-50 hover:text-red-600" title="Remove" onClick={() => onChange(list.filter((_, j) => j !== i))}><Trash2 size={15} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {missing.map((p) => (
          <button key={p.key} type="button" className="btn-outline btn-sm" onClick={() => onChange([...list, { ...p }])}><Plus size={13} /> {p.name}</button>
        ))}
        <button type="button" className="btn-soft btn-sm" disabled={list.length >= 30} onClick={() => onChange([...list, { key: newKey(), name: "", unit: "Per Item", price: 0, active: true }])}><Plus size={13} /> Custom Service</button>
      </div>
    </div>
  );
}

/** Simple way: one B&W price + one Colour price per page, fills the whole rate card */
function QuickRates({ onApply }) {
  const [bw, setBw] = useState(5);
  const [color, setColor] = useState(10);
  return (
    <div className="mb-5 rounded-2xl bg-brand-50/70 p-4 ring-1 ring-brand-100">
      <p className="text-sm font-bold">Quick Price Per Page</p>
      <p className="mb-3 text-xs text-ink-soft">
        Type Your Price Once, Click Apply, Then Save. You Can Still Fine Tune
        The Table Below.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-28">
          <label className="label">B&W Page</label>
          <RateInput value={bw} onChange={setBw} />
        </div>
        <div className="w-28">
          <label className="label">Colour Page</label>
          <RateInput value={color} onChange={setColor} />
        </div>
        <button
          type="button"
          className="btn-primary"
          onClick={() => onApply(bw, color)}
        >
          Apply To Rate Card
        </button>
      </div>
    </div>
  );
}

// Bug #15/#17: Pricing and Default Print Settings share ONE /shop/settings request with retry,
// so neither card stays empty on the first visit (cold API) until a reload or Save Details.
let settingsPromise = null;
function loadShopSettings(force = false) {
  if (!settingsPromise || force) {
    const attempt = (n) =>
      api("/shop/settings", { auth: "shop" }).catch((e) =>
        n > 0 ? new Promise((r) => setTimeout(r, 1200)).then(() => attempt(n - 1)) : Promise.reject(e),
      );
    settingsPromise = attempt(2).finally(() => {
      setTimeout(() => { settingsPromise = null; }, 5000);
    });
  }
  return settingsPromise;
}

function LoadFailed({ onRetry }) {
  return (
    <div className="card p-6 text-center">
      <p className="text-sm text-ink-soft">Could Not Load This Section.</p>
      <button type="button" className="btn-outline btn-sm mt-3" onClick={onRetry}>Retry</button>
    </div>
  );
}

function PricingCard() {
  const [p, setP] = useState(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const fileRef = useRef(null);
  const fetchPricing = (force) => {
    setFailed(false);
    loadShopSettings(force)
      .then((d) =>
        setP({ ...(d.pricing || {}), rates: { ...emptyRates(), ...(d.pricing?.rates || {}) } }),
      )
      .catch(() => setFailed(true));
  };
  useEffect(() => { fetchPricing(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!p && failed) return <LoadFailed onRetry={() => fetchPricing(true)} />;
  if (!p)
    return (
      <div className="card p-6">
        <Spinner />
      </div>
    );

  const setRate = (size, key, v) =>
    setP({
      ...p,
      rates: { ...p.rates, [size]: { ...p.rates[size], [key]: v } },
    });
  const sizes = p.mode === "perSize" ? RATE_SIZES : ["A4"];
  const save = async (patch = {}) => {
    setBusy(true);
    try {
      const body = {
        showPrice: p.showPrice,
        acceptUpi: p.acceptUpi,
        paymentWhen: p.paymentWhen || "upload",
        mode: p.mode,
        rates: p.rates,
        otherSizeExtra: Number(p.otherSizeExtra) || 0,
        upiId: p.upiId || "",
        upiPayeeName: p.upiPayeeName || "",
        upiMerchant: !!p.upiMerchant,
        upiMcc: p.upiMerchant ? String(p.upiMcc || "").trim() : "",
        showBill: p.showBill !== false,
        payMethods: { ...PM_DEFAULT, ...(p.payMethods || {}) },
        services: (p.services || []).map((s) => ({ key: s.key, name: String(s.name || "").trim(), unit: String(s.unit || "").trim(), price: Number(s.price) || 0, active: s.active !== false })),
        ...patch,
      };
      const d = await api("/shop/pricing", {
        method: "PUT",
        auth: "shop",
        body,
      });
      setP({ ...d.pricing, rates: { ...emptyRates(), ...d.pricing.rates } });
      toast.success("Pricing Saved");
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  };
  const uploadQr = async (file) => {
    if (!file) return;
    const fd = new FormData();
    fd.append("qr", file);
    try {
      const d = await api("/shop/pricing/upi-qr", {
        method: "POST",
        auth: "shop",
        form: fd,
      });
      setP((x) => ({ ...x, upiQr: d.pricing.upiQr }));
      toast.success("UPI QR Uploaded");
    } catch (e) {
      toast.error(e.message);
    }
  };
  const removeQr = async () => {
    try {
      await api("/shop/pricing/upi-qr", { method: "DELETE", auth: "shop" });
      setP((x) => ({ ...x, upiQr: null }));
    } catch (e) {
      toast.error(e.message);
    }
  };
  const a4 = p.rates.A4;

  return (
    <div className="card p-6" id="pricing">
      <div className="mb-1 flex items-center gap-2">
        <IndianRupee size={18} className="text-brand-600" />
        <h2 className="font-bold">Pricing & Customer Payment</h2>
      </div>
      <p className="mb-5 text-sm text-ink-soft">
        Rate Per Printed Page. Customers See A Live Price (Pages × Copies ×
        Rate). The Server Always Recalculates The Price.
      </p>

      <QuickRates
        onApply={(bw, color) => {
          const rates = { ...p.rates };
          sizes.forEach((size) => {
            rates[size] = {
              ...rates[size],
              bwSingle: bw,
              bwDouble: bw,
              colorSingle: color,
              colorDouble: color,
            };
          });
          setP({ ...p, rates });
          toast.success("Rates Filled. Press Save Pricing To Apply.");
        }}
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <span className="label mb-0">Rate Card</span>
        <div className="seg w-full sm:w-auto">
          <button
            type="button"
            data-active={p.mode === "simple"}
            onClick={() => setP({ ...p, mode: "simple" })}
          >
            Simple (A4 + Extra)
          </button>
          <button
            type="button"
            data-active={p.mode === "perSize"}
            onClick={() => setP({ ...p, mode: "perSize" })}
          >
            Per Paper Size
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-sm">
          <thead>
            <tr className="table-head">
              <th className="py-2 pr-2">Paper</th>
              {RATE_KEYS.map(([k, l]) => (
                <th key={k} className="px-1 py-2 text-right">
                  {l}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sizes.map((size) => (
              <tr key={size}>
                <td className="py-1.5 pr-2 font-semibold">
                  {size}
                  {size === "A4" && p.mode === "perSize" ? " / A5" : ""}
                </td>
                {RATE_KEYS.map(([k]) => (
                  <td key={k} className="px-1 py-1.5">
                    <RateInput
                      value={p.rates[size][k]}
                      onChange={(v) => setRate(size, k, v)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {p.mode === "simple" ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <label className="label mb-0">
            Extra Per Page For A3 / Legal / Letter
          </label>
          <div className="w-28">
            <RateInput
              value={Number(p.otherSizeExtra) || 0}
              onChange={(v) => setP({ ...p, otherSizeExtra: v })}
            />
          </div>
        </div>
      ) : (
        <p className="mt-2 text-xs text-ink-mute">
          Empty Size Rates Use The A4 Rate. A5 Uses The A4 Rate.
        </p>
      )}
      <p className="mt-2 text-xs text-ink-mute">
        Example: 10 Pages × 2 Copies B&W Single On A4 ={" "}
        {inr(10 * 2 * (a4.bwSingle || 0))}. Double Side Rate Is Per Printed
        Side.
      </p>

      <ServicesEditor services={p.services} onChange={(services) => setP({ ...p, services })} />

      <div className="mt-6 grid gap-4 border-t border-slate-100 pt-5 sm:grid-cols-2">
        <div className="space-y-1">
          <Toggle
            checked={!!p.showPrice}
            onChange={(v) => setP({ ...p, showPrice: v })}
            label="Show Price To Customer"
          />
          <p className="pl-14 text-xs text-ink-mute">
            Live Price On The Upload Page.
          </p>
        </div>
        <div className="space-y-1">
          <Toggle
            checked={!!p.acceptUpi}
            onChange={(v) => setP({ ...p, acceptUpi: v })}
            label="Accept Online Payment (UPI)"
          />
          <p className="pl-14 text-xs text-ink-mute">
            {p.paymentWhen === "after_print"
              ? "Customer Pays After Print Is Complete. You Verify."
              : "Customer Pays After Upload. You Verify."}
          </p>
        </div>
      </div>

      <div className="mt-5 rounded-2xl border border-slate-100 bg-slate-50/70 p-4">
        <p className="label mb-2">
          When Should The Customer See The Price & Pay Button?
        </p>
        <div className="seg w-full sm:w-auto">
          <button
            type="button"
            data-active={(p.paymentWhen || "upload") === "upload"}
            onClick={() => setP({ ...p, paymentWhen: "upload" })}
          >
            Right After Upload
          </button>
          <button
            type="button"
            data-active={p.paymentWhen === "after_print"}
            onClick={() => setP({ ...p, paymentWhen: "after_print" })}
          >
            After Print Is Complete
          </button>
        </div>
        <p className="mt-2 text-xs text-ink-mute">
          {p.paymentWhen === "after_print"
            ? 'Customer Sees "Price After Printing". When You Click Print / Mark Printed, The Amount And Pay Button Appear On Their Phone Instantly.'
            : "Customer Sees The Price And Can Pay As Soon As The Files Are Uploaded."}{" "}
          You Can Also Type A Final Amount By Hand On Any Job (Set Amount /
          Change Amount On The Dashboard).
        </p>
      </div>

      <div className="mt-5 rounded-2xl border border-slate-100 bg-slate-50/70 p-4">
        <Toggle
          checked={p.showBill !== false}
          onChange={(v) => setP({ ...p, showBill: v })}
          label="Show Bill (Total ₹) To Customer"
        />
        <p className="mt-1 pl-14 text-xs text-ink-mute">
          {p.showBill !== false
            ? "Customer Sees Pages × Rate = Total And The Pay Options."
            : "Customer Sees Only The Token. You Collect Payment Your Own Way."}
        </p>
        {p.showBill !== false && (
          <>
            <p className="label mb-2 mt-4">How Can The Customer Pay?</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                // [
                //   "upiApp",
                //   "UPI App Button",
                //   "Opens GPay / PhonePe / Paytm With Amount Filled",
                // ],
                // ["qr", "Payment QR", "QR With Exact Amount + Download QR"],
                [
                  "shopQr",
                  "My Shop QR Image",
                  "Your Uploaded QR (Customer Types Amount)",
                ],
                ["cash", "Pay At Counter", "Cash / Your Own Scanner"],
              ].map(([k, l, h]) => {
                const pm = { ...PM_DEFAULT, ...(p.payMethods || {}) };
                return (
                  <div key={k} className="space-y-1">
                    <Toggle
                      checked={pm[k]}
                      onChange={(v) =>
                        setP({ ...p, payMethods: { ...pm, [k]: v } })
                      }
                      label={l}
                    />
                    <p className="pl-14 text-xs text-ink-mute">{h}</p>
                  </div>
                );
              })}
            </div>
            <p className="mt-2 text-xs text-ink-mute">
              UPI App, QR And Shop QR Need "Accept Online Payment (UPI)" On And
              Your UPI ID Below.
            </p>
          </>
        )}
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label">Shop UPI ID</label>
          <input
            className="input"
            placeholder="yourshop@okicici"
            value={p.upiId || ""}
            onChange={(e) => setP({ ...p, upiId: e.target.value.trim() })}
          />
        </div>
        <div className="sm:col-span-2 space-y-1">
          <Toggle
            checked={!!p.upiMerchant}
            onChange={(v) => setP({ ...p, upiMerchant: v })}
            label="This Is A Business / Merchant UPI ID"
          />
          <p className="pl-14 text-xs text-ink-mute">
            Turn On Only For PhonePe Business, GPay For Business, Paytm Business
            Or A Bank Merchant UPI. Personal UPI IDs Get A "Risky Payment"
            Warning And Get Declined When Opened From A Website, So The UPI App
            Button Stays Hidden For Them (Customers Scan The QR Instead).
          </p>
          {p.upiMerchant && (
            <div className="pl-14 pt-2">
              <label className="label" htmlFor="upi-mcc">Merchant Category Code (MCC)</label>
              <input
                id="upi-mcc"
                className="input max-w-[10rem] font-mono"
                inputMode="numeric"
                maxLength={4}
                placeholder="e.g. 7338"
                value={p.upiMcc || ""}
                onChange={(e) => setP({ ...p, upiMcc: e.target.value.replace(/\D/g, "").slice(0, 4) })}
              />
              <p className="mt-1 text-xs text-ink-mute">
                4 Digit Code From Your Business UPI App / Bank. The Pay With UPI App Button Shows Only After It Is Saved.
              </p>
            </div>
          )}
        </div>
        <div>
          <label className="label">Payee Name</label>
          <input
            className="input"
            placeholder="Sharma Xerox"
            maxLength={60}
            value={p.upiPayeeName || ""}
            onChange={(e) => setP({ ...p, upiPayeeName: e.target.value })}
          />
        </div>
        <div className="sm:col-span-2">
          <label className="label">UPI QR Image (Optional)</label>
          <div className="flex flex-wrap items-center gap-3">
            {p.upiQr?.url ? (
              <img
                src={assetUrl(p.upiQr.url)}
                alt="UPI QR"
                className="h-24 w-24 rounded-xl border border-slate-100 object-contain"
              />
            ) : (
              <div className="grid h-24 w-24 place-items-center rounded-xl border border-dashed border-slate-200 text-xs text-ink-mute">
                No QR
              </div>
            )}
            <button
              type="button"
              className="btn-outline"
              onClick={() => fileRef.current?.click()}
            >
              <Upload size={15} /> {p.upiQr?.url ? "Change QR" : "Upload QR"}
            </button>
            {p.upiQr?.url && (
              <button type="button" className="btn-danger" onClick={removeQr}>
                <Trash2 size={15} /> Remove
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              onChange={(e) => {
                uploadQr(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>
          <p className="mt-1.5 text-xs text-ink-mute">
            Customers See The Options You Turned On Above. Phones Get Direct UPI
            App Buttons.
          </p>
        </div>
      </div>
      <div className="mt-5">
        <button
          type="button"
          className="btn-primary"
          disabled={busy}
          onClick={() => save()}
        >
          {busy ? "Saving…" : "Save Pricing"}
        </button>
      </div>
    </div>
  );
}

function PrintDefaultsCard() {
  const [v, setV] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    loadShopSettings()
      .then((d) => setV(d?.printDefaults || PRINT_DEFAULTS))
      .catch(() => setV(PRINT_DEFAULTS));
  }, []);
  if (!v)
    return (
      <div className="card p-6">
        <Spinner />
      </div>
    );
  const save = async (body) => {
    setBusy(true);
    try {
      const d = await api("/shop/print-defaults", {
        method: "PUT",
        auth: "shop",
        body,
      });
      setV(d.printDefaults);
      toast.success("Default Print Settings Saved");
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card p-6" id="print-defaults">
      <div className="mb-1 flex items-center gap-2">
        <Printer size={18} className="text-brand-600" />
        <h2 className="font-bold">Default Print Settings</h2>
      </div>
      <p className="mb-5 text-sm text-ink-soft">
        Already Set For You — Change Only If Needed. You Can Override Them On
        Any Job With Edit.
      </p>
      <PrintSettingsFields value={v} onChange={setV} defaults={v} />
      <div className="mt-4 rounded-xl bg-slate-50 p-3 text-xs text-ink-soft">
        <p>
          <b>Photos:</b> Margins, Scale, Orientation (Auto = By Photo Shape).{" "}
          <b>Text (.txt):</b> All Settings. <b>PDF:</b> Margins, Scale,
          Orientation (Prints Untouched On Defaults When The Size Matches).{" "}
          <b>Word:</b> Printed With The Document's Own Formatting.
        </p>
      </div>
      <p className="mt-3 text-xs text-ink-mute">Current: {printSummary(v)}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-primary"
          disabled={busy}
          onClick={() => save(v)}
        >
          {busy ? "Saving…" : "Save Defaults"}
        </button>
        <button
          type="button"
          className="btn-outline"
          disabled={busy}
          onClick={() => save(PRINT_DEFAULTS)}
        >
          Reset To Standard
        </button>
      </div>
    </div>
  );
}

export default function Settings() {
  const { shop, refresh } = useOutletContext();
  const { user } = useShopAuth();
  const loc = useLocation();
  const [f, setF] = useState({ ownerName: "", name: "", phone: "", city: "", address: "" });
  const [busy, setBusy] = useState(false);
  const incomplete = shop && (!shop.phone || !shop.city || !shop.address);
  useEffect(() => {
    if (shop)
      setF({
        ownerName: user?.name || "",
        name: shop.name || "",
        phone: shop.phone || "",
        city: shop.city || "",
        address: shop.address || "",
      });
  }, [shop, user?.name]);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/shop/profile", { method: "PUT", auth: "shop", body: f });
      await refresh();
      toast.success("Shop Details Saved");
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="text-2xl font-extrabold">Settings</h1>
      {(loc.state?.completeProfile || incomplete) && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Complete Your Shop Details (Shop Name, Mobile, City, Address). Customers See Them On Your Upload Page And Bills.
        </div>
      )}
      <div className="card p-6">
        <h2 className="mb-4 font-bold">Shop Details</h2>
        <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label">Owner Name</label>
            <input
              className="input"
              required
              minLength={2}
              value={f.ownerName}
              onChange={(e) => setF({ ...f, ownerName: e.target.value })}
            />
          </div>
          <div>
            <label className="label">Login Email</label>
            <div className="input flex items-center justify-between gap-2 bg-slate-50 text-ink-soft">
              <span className="truncate">{user?.email}</span>
              {user?.authProvider === "google" && (
                <span className="chip shrink-0 bg-white text-ink-soft ring-1 ring-slate-200">Google</span>
              )}
            </div>
          </div>
          <div className="sm:col-span-2">
            <label className="label">Shop Name</label>
            <input
              className="input"
              required
              value={f.name}
              onChange={(e) => setF({ ...f, name: e.target.value })}
            />
          </div>
          <div>
            <label className="label">Mobile</label>
            <input
              className="input"
              inputMode="tel"
              placeholder="98XXXXXXXX"
              value={f.phone}
              onChange={(e) => setF({ ...f, phone: e.target.value })}
            />
          </div>
          <div>
            <label className="label">City</label>
            <input
              className="input"
              value={f.city}
              onChange={(e) => setF({ ...f, city: e.target.value })}
            />
          </div>
          <div className="sm:col-span-2">
            <label className="label">Address</label>
            <input
              className="input"
              value={f.address}
              onChange={(e) => setF({ ...f, address: e.target.value })}
            />
          </div>
          <p className="text-xs text-ink-mute sm:col-span-2">
            Your QR Link (/s/{shop?.slug}) Stays The Same Even If You Change The
            Name.
          </p>
          <div>
            <button className="btn-primary" disabled={busy}>
              {busy ? "Saving…" : "Save Details"}
            </button>
          </div>
        </form>
      </div>
      <PricingCard />
      <PrintDefaultsCard />
      <div className="card p-6">
        <h2 className={`font-bold ${user?.passwordSet === false ? "mb-1" : "mb-4"}`}>{user?.passwordSet === false ? "Set A Password" : "Change Password"}</h2>
        {user?.passwordSet === false && (
          <p className="mb-4 text-sm text-ink-soft">You Signed Up With Google. Set A Password To Also Login With Email And Password.</p>
        )}
        <PasswordForm auth="shop" noCurrent={user?.passwordSet === false} onDone={refresh} />
      </div>
    </div>
  );
}
