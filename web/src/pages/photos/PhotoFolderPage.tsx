import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";
import { goBack } from "../../lib/goBack";
import { can, isOwner } from "../../lib/permissions";
import { thaiDateShort } from "../../lib/siteSurvey";
import { folderPhotoUrl, kindOf, PHOTO_KINDS, photoDay, photoTime, safeName, uploadShot, zipFolder, type FolderPhoto, type PhotoFolder, type PhotoKind, type Shot } from "../../lib/photoFolders";
import { ImageViewer } from "../chat/ImageViewer";
import { saveFile } from "../chat/mediaActions";
import StampCamera from "./StampCamera";

type Pending = Shot & { failed?: string };

// จำประเภทงานที่เลือกล่าสุดไว้ในเครื่อง (ช่างติดตั้งไม่ต้องกดเลือกใหม่ทุกครั้ง)
const KIND_KEY = "photo-kind";
function savedKind(): PhotoKind {
  try {
    return kindOf(localStorage.getItem(KIND_KEY) as PhotoKind)?.key ?? "survey";
  } catch {
    return "survey";
  }
}

export default function PhotoFolderPage() {
  const id = Number(useParams().id);
  const nav = useNavigate();
  const { staff } = useAuth();
  // เปิดมาจากนัด (?job=<id>&kind=…) → ปุ่มกลับไปที่นัด และตั้งประเภทรูปให้ตามงาน
  const [params] = useSearchParams();
  const job = Number(params.get("job")) || 0;
  const back = job ? `/appointments/${job}/edit` : can(staff, "photos.use") ? "/photos" : "/appointments";
  const [folder, setFolder] = useState<PhotoFolder | null>(null);
  const [photos, setPhotos] = useState<FolderPhoto[]>([]);
  const [pending, setPending] = useState<Pending[]>([]);
  const [error, setError] = useState("");
  const [camera, setCamera] = useState(false);
  const [kind, setKind] = useState<PhotoKind>(() => kindOf(params.get("kind") as PhotoKind)?.key ?? savedKind());
  const [only, setOnly] = useState<PhotoKind | null>(null); // กรองดูเฉพาะประเภท
  const [viewId, setViewId] = useState<number | null>(null);
  const [edit, setEdit] = useState<{ name: string; address: string } | null>(null);
  const [zip, setZip] = useState("");
  const [net, setNet] = useState(0);
  const [lastUrl, setLastUrl] = useState<string>();

  useEffect(() => {
    api
      .get<{ folder: PhotoFolder; photos: FolderPhoto[] }>(`/photo-folders/${id}`)
      .then((r) => {
        setFolder(r.folder);
        setPhotos(r.photos);
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : "โหลดไม่สำเร็จ"));
  }, [id]);

  // ส่งรูปทีละใบอยู่เบื้องหลัง ถ่ายต่อได้เลย — ส่งไม่ผ่านจะค้างไว้ให้กดส่งใหม่
  const queue = useRef<Shot[]>([]);
  const sending = useRef(false);
  const send = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    for (let s = queue.current.shift(); s; s = queue.current.shift()) {
      const shot = s;
      try {
        const photo = await uploadShot(id, shot);
        setPhotos((l) => (l.some((p) => p.id === photo.id) ? l : [photo, ...l]));
        setPending((l) => l.filter((p) => p.key !== shot.key));
      } catch (e) {
        const msg = e instanceof TypeError ? "ไม่มีสัญญาณเน็ต" : e instanceof Error ? e.message : "ส่งไม่สำเร็จ";
        setPending((l) => l.map((p) => (p.key === shot.key ? { ...p, failed: msg } : p)));
      }
    }
    sending.current = false;
  }, [id]);

  function onShot(s: Shot) {
    setLastUrl(s.url);
    setPending((l) => [s, ...l]);
    queue.current.push(s);
    void send();
  }
  const failed = pending.filter((p) => p.failed);
  const failedRef = useRef(failed);
  failedRef.current = failed;
  const retry = useCallback(() => {
    const again = failedRef.current.filter((p) => !queue.current.some((s) => s.key === p.key));
    if (!again.length) return;
    queue.current.push(...again);
    setPending((l) => l.map((p) => (again.some((a) => a.key === p.key) ? { ...p, failed: undefined } : p)));
    void send();
  }, [send]);

  useEffect(() => {
    const onOnline = () => {
      setNet((n) => n + 1); // รูปที่โหลดไม่ขึ้นตอนเน็ตหลุด ให้โหลดใหม่
      retry();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [retry]);
  useEffect(() => {
    if (!pending.length) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending.length]);

  const fail = (e: unknown, msg: string) => window.alert(e instanceof Error ? e.message : msg);

  async function saveEdit() {
    if (!edit) return;
    try {
      const r = await api.put<{ folder: PhotoFolder }>(`/photo-folders/${id}`, edit);
      setFolder(r.folder);
      setEdit(null);
    } catch (e) {
      fail(e, "บันทึกไม่สำเร็จ");
    }
  }
  async function removePhoto(p: FolderPhoto) {
    if (!window.confirm("ลบรูปนี้? ลบแล้วกู้คืนไม่ได้")) return;
    try {
      await api.delete(`/photo-folders/photo/${p.id}`);
      setViewId(null);
      setPhotos((l) => l.filter((x) => x.id !== p.id));
    } catch (e) {
      fail(e, "ลบไม่สำเร็จ");
    }
  }
  async function removeFolder() {
    if (!window.confirm(`ลบโฟลเดอร์นี้พร้อมรูปทั้งหมด ${photos.length} รูป? ลบแล้วกู้คืนไม่ได้`)) return;
    try {
      await api.delete(`/photo-folders/${id}`);
      nav(back, { replace: true });
    } catch (e) {
      fail(e, "ลบไม่สำเร็จ");
    }
  }
  async function download() {
    if (!folder) return;
    try {
      setZip(`0/${photos.length}`);
      await saveFile(await zipFolder(folder.name, photos, (n) => setZip(`${n}/${photos.length}`)));
    } catch (e) {
      fail(e, "โหลดไม่สำเร็จ");
    } finally {
      setZip("");
    }
  }

  if (error) return <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!folder) return <p className="text-sm text-gray-500">กำลังโหลด…</p>;

  function pickKind(k: PhotoKind) {
    setKind(k);
    try {
      localStorage.setItem(KIND_KEY, k);
    } catch {
      // จำไม่ได้ก็ไม่เป็นไร
    }
  }
  const kinds = PHOTO_KINDS.map((k) => ({ ...k, count: photos.filter((p) => p.kind === k.key).length })).filter((k) => k.count);
  const filter = kinds.some((k) => k.key === only) ? only : null;
  const visible = filter ? photos.filter((p) => p.kind === filter) : photos;

  const days: [string, FolderPhoto[]][] = [];
  for (const p of visible) {
    const label = thaiDateShort(new Date(p.taken_at));
    const day = days.find((d) => d[0] === label);
    if (day) day[1].push(p);
    else days.push([label, [p]]);
  }
  const status = failed.length ? `ยังไม่ได้ส่ง ${failed.length} รูป` : pending.length ? `กำลังส่ง ${pending.length} รูป…` : photos.length ? `เก็บแล้ว ${photos.length} รูป` : "";
  const input = "w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-brand-navy focus:outline-none";
  const grid = "grid grid-cols-3 gap-1.5 md:grid-cols-4";

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2">
        <Link
          to={back}
          onClick={(e) => {
            const stay = pending.length > 0 && !window.confirm("ยังมีรูปที่ส่งไม่เสร็จ ออกแล้วรูปที่ส่งไม่ผ่านจะหาย ออกเลยไหม?");
            if (!stay && !job) return;
            e.preventDefault();
            if (!stay) goBack(nav, back); // มาจากนัด = ถอยกลับ ไม่เปิดหน้านัดซ้อนอีกชั้น
          }}
          aria-label="กลับ"
          className="px-1 text-xl leading-7 text-gray-600"
        >
          ‹
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-bold text-gray-900">{folder.name}</h1>
          <p className="text-xs text-gray-500">{folder.address || "ยังไม่มีที่อยู่ (จะไม่ขึ้นบนรูป)"}</p>
        </div>
        <button type="button" onClick={() => setEdit(edit ? null : { name: folder.name, address: folder.address })} className="rounded-lg border px-3 py-1.5 text-xs text-gray-700">
          แก้ไข
        </button>
      </div>

      {edit && (
        <section className="space-y-2 rounded-xl border bg-white p-3">
          <label className="block text-xs text-gray-500">
            ชื่อโฟลเดอร์
            <input className={input} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
          </label>
          <label className="block text-xs text-gray-500">
            ที่อยู่ที่ขึ้นบนรูป (มีผลกับรูปที่ถ่ายใหม่)
            <input className={input} value={edit.address} onChange={(e) => setEdit({ ...edit, address: e.target.value })} />
          </label>
          <div className="flex items-center justify-between pt-1">
            <button type="button" onClick={saveEdit} className="rounded-lg bg-brand-navy px-4 py-2 text-sm font-medium text-white">
              บันทึก
            </button>
            {isOwner(staff) && (
              <button type="button" onClick={removeFolder} className="text-xs text-red-600 underline">
                ลบโฟลเดอร์
              </button>
            )}
          </div>
        </section>
      )}

      <div className="flex gap-2">
        <button type="button" onClick={() => setCamera(true)} className="flex-1 rounded-lg bg-brand-navy px-4 py-2.5 text-sm font-medium text-white">
          📷 ถ่ายรูป
        </button>
        {photos.length > 0 && (
          <button type="button" disabled={Boolean(zip)} onClick={download} className="rounded-lg border bg-white px-4 py-2.5 text-sm text-gray-700 disabled:opacity-60">
            {zip ? `กำลังโหลด ${zip}` : "⬇ โหลดทั้งโฟลเดอร์"}
          </button>
        )}
      </div>

      {failed.length > 0 && (
        <div className="flex items-center gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <span className="flex-1">
            ยังไม่ได้ส่ง {failed.length} รูป ({failed[0].failed}) — อย่าเพิ่งปิดแอป
          </span>
          <button type="button" onClick={retry} className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium">
            ส่งใหม่
          </button>
        </div>
      )}
      {pending.length > 0 && (
        <div className={grid}>
          {pending.map((p) => (
            <div key={p.key} className="relative aspect-square overflow-hidden rounded-lg bg-gray-200">
              <img src={p.url} alt="รูปที่กำลังส่ง" className="h-full w-full object-cover opacity-60" />
              <span className={`absolute inset-x-0 bottom-0 py-0.5 text-center text-xs text-white ${p.failed ? "bg-red-600" : "bg-black/60"}`}>{p.failed ? "ยังไม่ได้ส่ง" : "กำลังส่ง…"}</span>
            </div>
          ))}
        </div>
      )}

      {kinds.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {[{ key: null, label: "ทั้งหมด", count: photos.length }, ...kinds].map((k) => (
            <button
              key={k.label}
              type="button"
              onClick={() => setOnly(k.key)}
              className={`rounded-full border px-3 py-1 text-xs ${filter === k.key ? "border-brand-navy bg-brand-navy text-white" : "border-gray-200 bg-white text-gray-700"}`}
            >
              {k.label} {k.count}
            </button>
          ))}
        </div>
      )}

      {photos.length === 0 && pending.length === 0 && <p className="py-8 text-center text-sm text-gray-500">ยังไม่มีรูป</p>}
      {days.map(([label, list]) => (
        <section key={label}>
          <h2 className="mb-1.5 text-xs font-medium text-gray-500">
            {label} · {list.length} รูป
          </h2>
          <div className={grid}>
            {list.map((p) => (
              <button key={p.id} type="button" onClick={() => setViewId(p.id)} className="relative aspect-square overflow-hidden rounded-lg bg-gray-200">
                {p.kind && <span className="absolute left-1 top-1 rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white">{kindOf(p.kind)?.short}</span>}
                <img key={net} src={folderPhotoUrl(p)} alt={`รูปเวลา ${new Date(p.taken_at).toLocaleTimeString("th-TH")}`} loading="lazy" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        </section>
      ))}

      {camera && (
        <StampCamera
          customer={folder.name}
          address={folder.address}
          staff={staff?.name || ""}
          status={status}
          kind={kind}
          onKind={pickKind}
          lastUrl={lastUrl || (photos[0] && folderPhotoUrl(photos[0]))}
          onShot={onShot}
          onClose={() => setCamera(false)}
        />
      )}
      {viewId !== null && (
        <ImageViewer
          images={visible}
          startId={viewId}
          onClose={() => setViewId(null)}
          urlOf={folderPhotoUrl}
          nameOf={(p) => `${safeName(folder.name)}-${photoDay(new Date(p.taken_at))}-${photoTime(new Date(p.taken_at))}.jpg`}
          onDelete={isOwner(staff) ? removePhoto : undefined}
        />
      )}
    </div>
  );
}
