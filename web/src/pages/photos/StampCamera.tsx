import { useEffect, useRef, useState } from "react";
import { drawStamp, ORIENT_LABEL, PHOTO_MAX, stampPhoto, toJpeg, wrongOrient, type Fix, type Orient } from "../../lib/siteSurvey";
import { kindOf, PHOTO_KINDS, type PhotoKind, type Shot } from "../../lib/photoFolders";
import { useBackToClose } from "../../lib/useBackToClose";

type Caps = MediaTrackCapabilities & { torch?: boolean; zoom?: { min: number; max: number } };
type Props = { customer: string; address: string; staff: string; status: string; lastUrl?: string; tag?: string; kind?: PhotoKind; onKind?: (k: PhotoKind) => void; stampName?: string; orient?: Orient; mode?: "stamp" | "clean" | "both"; onShot: (s: Shot) => void; onClose: () => void };

const newKey = () => `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;

// กล้องในแอป: เห็นเวลา/ที่อยู่/พิกัดบนจอก่อนกดถ่าย รูปที่ได้เหมือนที่เห็น
// mode: stamp = มี Time Stamp / clean = รูปสะอาด / both = กดครั้งเดียวได้ทั้งคู่ (blob = สะอาด, stamped = มี Time Stamp)
// customer = ข้อความบนหัวจอ, stampName = ชื่อลูกค้าบนรูป (ไม่ใส่ = ใช้ customer)
export default function StampCamera({ customer, address, staff, status, lastUrl, tag, kind, onKind, stampName, orient, mode = "stamp", onShot, onClose }: Props) {
  useBackToClose(onClose);
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const fixRef = useRef<Fix>(null);
  const [gps, setGps] = useState<"wait" | "ok" | "off">("wait");
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [restart, setRestart] = useState(0);
  const [ready, setReady] = useState(false);
  const [wrongWay, setWrongWay] = useState(false); // ถือมือถือผิดแนวจากที่กำหนด
  const [error, setError] = useState("");
  const [torch, setTorch] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [caps, setCaps] = useState<Caps>({});
  const [flash, setFlash] = useState(false);
  const [busy, setBusy] = useState(false);

  const info = (at: Date) => ({
    at,
    fix: fixRef.current,
    address,
    customer: stampName ?? customer,
    staff,
    tag: tag || kindOf(kind)?.label,
    gpsText: gps === "wait" ? "กำลังหาพิกัด…" : undefined,
  });
  const mustRotate = Boolean(orient && ready && wrongWay && !error);
  const track = () => (videoRef.current?.srcObject as MediaStream | null)?.getVideoTracks()[0];

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    setReady(false);
    setTorch(false);
    setZoom(1);
    setCaps({});
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("no camera api");
        const s = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1440 } },
        });
        if (stopped) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        const v = videoRef.current!;
        v.srcObject = s;
        await v.play().catch(() => {});
        setError("");
        setCaps((s.getVideoTracks()[0].getCapabilities?.() as Caps) || {});
      } catch (e) {
        if (stopped) return;
        setError(
          e instanceof DOMException && e.name === "NotAllowedError"
            ? "ยังไม่ได้อนุญาตให้ใช้กล้อง — เปิดสิทธิ์กล้องให้แอปนี้ในตั้งค่ามือถือ"
            : "เปิดกล้องในแอปไม่ได้บนเครื่องนี้"
        );
      }
    })();
    return () => {
      stopped = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [facing, restart]);

  // สลับแอปแล้วกลับมา: มือถือมักหยุดกล้องไปแล้ว ให้เปิดใหม่
  useEffect(() => {
    const onVis = () => document.visibilityState === "visible" && setRestart((n) => n + 1);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  useEffect(() => {
    if (!navigator.geolocation) return setGps("off");
    const id = navigator.geolocation.watchPosition(
      (p) => {
        fixRef.current = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy };
        setGps("ok");
      },
      () => !fixRef.current && setGps("off"),
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 }
    );
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  // แถบเวลาบนจอ
  useEffect(() => {
    void document.fonts?.load('700 30px "Noto Sans Thai"', "ทดสอบ 0123");
    const draw = () => {
      const v = videoRef.current;
      const c = overlayRef.current;
      if (!v?.videoWidth || !c) return;
      setWrongWay(wrongOrient(v.videoWidth, v.videoHeight, orient));
      const k = Math.min(1, PHOTO_MAX / Math.max(v.videoWidth, v.videoHeight));
      c.width = Math.round(v.videoWidth * k);
      c.height = Math.round(v.videoHeight * k);
      if (mode === "stamp") drawStamp(c.getContext("2d")!, c.width, c.height, info(new Date()));
    };
    draw();
    const t = setInterval(draw, 500);
    return () => clearInterval(t);
  });

  async function emit(at: Date, make: () => Promise<{ blob: Blob; stamped?: Blob }>) {
    setBusy(true);
    try {
      const fix = fixRef.current;
      const { blob, stamped } = await make();
      onShot({ key: newKey(), blob, stamped, url: URL.createObjectURL(blob), at, fix, kind });
    } catch (e) {
      window.alert(e instanceof Error ? e.message : "ถ่ายรูปไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  function shoot() {
    const v = videoRef.current;
    if (!v?.videoWidth || busy || wrongOrient(v.videoWidth, v.videoHeight, orient)) return;
    const at = new Date();
    const k = Math.min(1, PHOTO_MAX / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(v.videoWidth * k);
    c.height = Math.round(v.videoHeight * k);
    const g = c.getContext("2d")!;
    g.drawImage(v, 0, 0, c.width, c.height);
    const stamp = { ...info(at), gpsText: undefined };
    setFlash(true);
    setTimeout(() => setFlash(false), 120);
    void emit(at, async () => {
      if (mode === "clean") return { blob: await toJpeg(c) };
      const clean = mode === "both" ? await toJpeg(c) : null;
      drawStamp(g, c.width, c.height, stamp);
      const stamped = await toJpeg(c);
      return clean ? { blob: clean, stamped } : { blob: stamped };
    });
  }

  const apply = (c: Record<string, unknown>) => track()?.applyConstraints({ advanced: [c as MediaTrackConstraintSet] });
  const maxZoom = Math.min(caps.zoom?.max ?? 1, 4);
  const round = "flex h-11 min-w-11 items-center justify-center rounded-full bg-white/15 px-2 text-sm text-white";

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black text-white landscape:flex-row" role="dialog" aria-label="กล้องถ่ายรูปหน้างาน">
      <div className="flex flex-shrink-0 items-center gap-2 p-3 pt-[max(0.75rem,env(safe-area-inset-top))] landscape:w-24 landscape:flex-col">
        <button onClick={onClose} aria-label="ปิดกล้อง" className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-white text-base font-semibold text-gray-900">
          ✕
        </button>
        <span className="min-w-0 flex-1 truncate text-center text-sm landscape:w-full">{customer}</span>
        {caps.torch ? (
          <button
            aria-label="ไฟฉาย"
            className={`${round} ${torch ? "!bg-yellow-400 !text-gray-900" : ""}`}
            onClick={() => apply({ torch: !torch })?.then(() => setTorch(!torch)).catch(() => {})}
          >
            ⚡
          </button>
        ) : (
          <span className="w-11 landscape:hidden" />
        )}
      </div>

      <div className="relative min-h-0 min-w-0 flex-1">
        <video ref={videoRef} playsInline muted autoPlay onLoadedMetadata={() => setReady(true)} className="absolute inset-0 h-full w-full object-contain" />
        <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full object-contain" />
        {mustRotate && (
          <div className="absolute inset-x-4 top-4 rounded-xl bg-black/70 p-3 text-center text-sm">
            <p>🔄 หมุนมือถือเป็น{ORIENT_LABEL[orient!]}ก่อนถ่าย</p>
            <button onClick={() => fileRef.current?.click()} disabled={busy} className="mt-1 py-1 text-xs underline">
              หมุนแล้วจอไม่ตาม? ใช้กล้องของมือถือแทน
            </button>
          </div>
        )}
        {flash && <div className="absolute inset-0 bg-white/80" />}
        {error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black px-8 text-center text-sm">
            <p>{error}</p>
            <button onClick={() => setRestart((n) => n + 1)} className="rounded-lg border border-white/40 px-4 py-2">
              ลองใหม่
            </button>
            <button onClick={() => fileRef.current?.click()} disabled={busy} className="rounded-lg bg-white px-4 py-2 font-medium text-gray-900">
              ใช้กล้องของมือถือแทน
            </button>
          </div>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            const at = new Date();
            if (!f) return;
            const stamp = { ...info(at), gpsText: undefined };
            void emit(at, async () => {
              const blob = await stampPhoto(f, mode === "stamp" ? stamp : null, orient);
              return mode === "both" ? { blob, stamped: await stampPhoto(f, stamp, orient) } : { blob };
            });
          }}
        />
      </div>

      <div className="flex-shrink-0 p-3 pb-[max(1rem,env(safe-area-inset-bottom))] landscape:flex landscape:w-28 landscape:flex-col landscape:justify-center">
        <p className="mb-2 min-h-4 text-center text-xs text-white/70">{status || (gps === "off" ? "ไม่ได้เปิดตำแหน่ง (GPS)" : "")}</p>
        {onKind && (
          <div role="radiogroup" aria-label="ประเภทงาน" className="mb-3 flex justify-center gap-1.5 landscape:flex-col">
            {PHOTO_KINDS.map((k) => (
              <button
                key={k.key}
                role="radio"
                aria-checked={kind === k.key}
                onClick={() => onKind(k.key)}
                className={`rounded-full px-3 py-1.5 text-xs landscape:px-1 ${kind === k.key ? "bg-yellow-400 font-semibold text-gray-900" : "bg-white/15 text-white"}`}
              >
                {k.label}
              </button>
            ))}
          </div>
        )}
        <div className="flex items-center justify-around landscape:flex-col landscape:gap-4">
          <button onClick={onClose} aria-label="ดูรูปในโฟลเดอร์" className="h-12 w-12 overflow-hidden rounded-lg bg-white/15">
            {lastUrl && <img src={lastUrl} alt="รูปล่าสุด" className="h-full w-full object-cover" />}
          </button>
          <button onClick={shoot} disabled={!ready || busy || Boolean(error) || mustRotate} aria-label="ถ่ายรูป" className="h-[72px] w-[72px] rounded-full border-4 border-white p-1 disabled:opacity-40">
            <span className="block h-full w-full rounded-full bg-white" />
          </button>
          <div className="flex flex-col gap-2">
            <button onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))} aria-label="สลับกล้องหน้า/หลัง" className={`${round} text-2xl`}>
              ⟲
            </button>
            {maxZoom >= 2 && (
              <button
                aria-label="ซูม"
                className={round}
                onClick={() => {
                  const z = zoom >= maxZoom ? 1 : Math.min(maxZoom, zoom * 2);
                  apply({ zoom: Math.max(caps.zoom!.min, z) })?.then(() => setZoom(z)).catch(() => {});
                }}
              >
                {zoom}x
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
