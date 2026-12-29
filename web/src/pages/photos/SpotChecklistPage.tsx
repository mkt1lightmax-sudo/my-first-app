import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";
import { isOwner } from "../../lib/permissions";
import { goBack } from "../../lib/goBack";
import { SPOTS, spotLabel, type Spot } from "../../lib/photoSpots";
import { SLOTS, type SitePhotos } from "../../lib/siteSurvey";
import { folderPhotoUrl, photoDay, photoTime, safeName, uploadFormShot, uploadShot, type FolderPhoto, type PhotoFolder, type Shot } from "../../lib/photoFolders";
import { useShotQueue } from "../../lib/useShotQueue";
import { ImageViewer } from "../chat/ImageViewer";
import FailedShots from "./FailedShots";
import StampCamera from "./StampCamera";

type SpotShot = Shot & { spot: string; slot?: string };

// รายการภาพหน้างาน 16 จุดของนัดสำรวจ: รูปสะอาดเก็บในโฟลเดอร์ลูกค้า จุดที่ตรงกับภาคผนวก ข ได้รูปมี Time Stamp ลงฟอร์มให้ด้วย
export default function SpotChecklistPage() {
  const job = Number(useParams().id);
  const nav = useNavigate();
  const { staff } = useAuth();
  const [folder, setFolder] = useState<PhotoFolder | null>(null);
  const [photos, setPhotos] = useState<FolderPhoto[]>([]);
  const [form, setForm] = useState<SitePhotos>({});
  const [error, setError] = useState("");
  const [camera, setCamera] = useState<{ spot: Spot; slot?: string; label?: string } | null>(null);
  const [viewId, setViewId] = useState<number | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const { id } = await api.post<{ id: number }>(`/photo-folders/for-appointment/${job}`, {});
        const [f, s] = await Promise.all([
          api.get<{ folder: PhotoFolder; photos: FolderPhoto[] }>(`/photo-folders/${id}`),
          api.get<{ photos: SitePhotos }>(`/site-surveys/for-appointment/${job}`),
        ]);
        setFolder(f.folder);
        setPhotos(f.photos);
        setForm(s.photos);
      } catch (e) {
        setError(e instanceof ApiError ? e.message : "โหลดไม่สำเร็จ");
      }
    })();
  }, [job]);

  const { pending, failed, add, retry, canLeave } = useShotQueue<SpotShot>(async (s) => {
    if (!folder) return;
    const photo = await uploadShot(folder.id, s);
    if (s.stamped && s.slot) setForm(await uploadFormShot(job, s.slot, s));
    setPhotos((l) => (l.some((p) => p.id === photo.id) ? l : [photo, ...l])); // ส่งครบทั้ง 2 แบบแล้วค่อยย้ายจาก "กำลังส่ง" (ไม่ให้นับซ้ำ)
  });

  async function toggleNa(spot: Spot, na: boolean) {
    if (!folder) return;
    try {
      const r = await api.put<{ spots_na: string[] }>(`/photo-folders/${folder.id}/spots`, { spot: spot.key, na });
      setFolder((f) => (f ? { ...f, spots_na: r.spots_na } : f));
    } catch (e) {
      window.alert(e instanceof ApiError ? e.message : "บันทึกไม่สำเร็จ");
    }
  }
  async function removePhoto(p: FolderPhoto) {
    if (!window.confirm("ลบรูปนี้? ลบแล้วกู้คืนไม่ได้ (รูปในภาคผนวก ข ไม่ถูกลบ)")) return;
    try {
      await api.delete(`/photo-folders/photo/${p.id}`);
      setViewId(null);
      setPhotos((l) => l.filter((x) => x.id !== p.id));
    } catch (e) {
      window.alert(e instanceof ApiError ? e.message : "ลบไม่สำเร็จ");
    }
  }

  if (error) return <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!folder) return <p className="text-sm text-gray-500">กำลังโหลด…</p>;

  const of = (key: string) => photos.filter((p) => p.spot === key);
  const na = folder.spots_na || [];
  const done = SPOTS.filter((s) => of(s.key).length > 0 || na.includes(s.key)).length;
  const clean = SPOTS.flatMap((s) => of(s.key));
  // ช่องนี้ในภาคผนวก ข ยังขาดกี่รูป (นับรูปที่กำลังส่งด้วย)
  const formLeft = (slot?: string) => {
    const count = SLOTS.find((s) => s.key === slot)?.count ?? 0;
    const have = Array.from({ length: count }, (_, i) => form[slot!]?.[i]).filter(Boolean).length;
    return Math.max(0, count - have - pending.filter((p) => p.slot === slot && p.stamped).length);
  };
  const shotCount = (key: string) => of(key).length + pending.filter((p) => p.spot === key).length;
  const leave = (go: () => void) => canLeave() && go();

  return (
    <div className="space-y-4 pb-6">
      <div className="flex items-center gap-1">
        <button type="button" onClick={() => leave(() => goBack(nav, `/appointments/${job}/edit`))} aria-label="กลับ" className="-ml-2 px-3 py-1 text-2xl leading-7 text-gray-600">
          ‹
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-bold text-gray-900">{folder.name}</h1>
          <p className="text-xs text-gray-500">รายการภาพหน้างาน · รูปไม่มี Time Stamp</p>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${done === SPOTS.length ? "bg-[#EDF4EF] text-[#4C6B57]" : "bg-gray-100 text-gray-600"}`}>
          {done}/{SPOTS.length} จุด
        </span>
      </div>
      <p className="text-xs text-gray-500">
        จุดที่มี 📋 ถ่ายครั้งเดียวได้ 2 แบบ: รูปสะอาดเก็บที่นี่ รูปมี Time Stamp ลงภาคผนวก ข ให้เอง
      </p>
      <FailedShots failed={failed} onRetry={retry} />

      <section className="divide-y overflow-hidden rounded-2xl border bg-white">
        {SPOTS.map((s, n) => {
          const mine = of(s.key);
          const waiting = pending.filter((p) => p.spot === s.key);
          const has = mine.length + waiting.length > 0;
          const isNa = !has && na.includes(s.key);
          const linked = s.shots.filter((x) => x.slot);
          // บันไดเป็นของ "ถ้ามี" ไม่ต้องเตือนว่าขาด
          const left = has ? linked.filter((x) => x.slot !== "ladder").map((x) => ({ ...x, left: formLeft(x.slot) })).filter((x) => x.left > 0) : [];
          return (
            <div key={s.key} data-spot={s.key} className="p-3">
              <div className="flex items-center gap-2.5">
                <span
                  className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-xs font-semibold ${has ? "bg-[#4C6B57] text-white" : isNa ? "bg-gray-300 text-white" : "border border-gray-300 text-gray-500"}`}
                >
                  {has ? "✓" : isNa ? "–" : n + 1}
                </span>
                <div className={`min-w-0 flex-1 text-sm ${isNa ? "text-gray-400" : "text-gray-900"}`}>
                  {s.label} {linked.length > 0 && <span title="ลงภาคผนวก ข ด้วย">📋</span>}
                </div>
                {!has && (
                  <button type="button" onClick={() => toggleNa(s, !isNa)} className="flex-shrink-0 px-1.5 py-1.5 text-xs text-gray-500 underline">
                    {isNa ? "ยกเลิก" : "ไม่มี"}
                  </button>
                )}
                {!isNa &&
                  s.shots.map((x) => (
                    <button
                      key={x.slot ?? s.key}
                      type="button"
                      onClick={() => setCamera({ spot: s, slot: x.slot, label: x.label })}
                      className={`flex-shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-medium ${has ? "border text-gray-700" : "bg-brand-navy text-white"}`}
                    >
                      {x.label ?? (has ? "ถ่ายเพิ่ม" : "📷 ถ่าย")}
                    </button>
                  ))}
              </div>
              {left.length > 0 && (
                <p className="ml-8 mt-1 text-xs text-[#9A5B23]">ภาคผนวก ข ต้องการ{left.map((x) => `${x.label ?? ""}อีก ${x.left} รูป`).join(" · ")}</p>
              )}
              {has && (
                <div className="no-scrollbar ml-8 mt-2 flex gap-1.5 overflow-x-auto">
                  {waiting.map((p) => (
                    <div key={p.key} className="relative h-16 w-20 flex-shrink-0 overflow-hidden rounded-lg bg-gray-200">
                      <img src={p.url} alt="รูปที่กำลังส่ง" className="h-full w-full object-cover opacity-60" />
                      <span className={`absolute inset-x-0 bottom-0 text-center text-[10px] text-white ${p.failed ? "bg-red-600" : "bg-black/60"}`}>{p.failed ? "ยังไม่ได้ส่ง" : "กำลังส่ง…"}</span>
                    </div>
                  ))}
                  {mine.map((p) => (
                    <button key={p.id} type="button" onClick={() => setViewId(p.id)} className="h-16 w-20 flex-shrink-0 overflow-hidden rounded-lg bg-gray-200">
                      <img src={folderPhotoUrl(p)} alt={s.label} loading="lazy" className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
              {mine[0] && (
                <p className="ml-8 mt-1 text-[11px] text-gray-400">
                  ถ่ายล่าสุด {new Date(mine[0].taken_at).toLocaleString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                  {mine[0].by_name ? ` · ${mine[0].by_name}` : ""}
                </p>
              )}
            </div>
          );
        })}
      </section>

      <Link
        to={`/photos/${folder.id}?job=${job}&kind=checkin`}
        onClick={(e) => !canLeave() && e.preventDefault()}
        className="flex items-center justify-between rounded-2xl border bg-white px-4 py-3 text-sm text-gray-700 hover:bg-gray-50"
      >
        <span>📁 รูปทั้งโฟลเดอร์ · เช็กอินแบบมี Time Stamp</span>
        <span className="text-gray-400">›</span>
      </Link>

      {camera && (
        <StampCamera
          customer={camera.label ?? camera.spot.label}
          address={folder.address}
          staff={staff?.name || ""}
          stampName={folder.name}
          tag="สำรวจ"
          mode={camera.slot && formLeft(camera.slot) > 0 ? "both" : "clean"}
          orient={camera.spot.orient}
          status={`ถ่ายแล้ว ${shotCount(camera.spot.key)} รูป${camera.slot && formLeft(camera.slot) > 0 ? ` · ภาคผนวก ข ต้องการอีก ${formLeft(camera.slot)}` : ""}`}
          lastUrl={pending.find((p) => p.spot === camera.spot.key)?.url || (of(camera.spot.key)[0] && folderPhotoUrl(of(camera.spot.key)[0]))}
          onShot={(s) => add({ ...s, kind: "survey", spot: camera.spot.key, slot: camera.slot })}
          onClose={() => setCamera(null)}
        />
      )}
      {viewId !== null && (
        <ImageViewer
          images={clean}
          startId={viewId}
          onClose={() => setViewId(null)}
          urlOf={folderPhotoUrl}
          nameOf={(p) => `${safeName(folder.name)}-${safeName(spotLabel(p.spot) || "")}-${photoDay(new Date(p.taken_at))}-${photoTime(new Date(p.taken_at))}.jpg`}
          onDelete={isOwner(staff) ? removePhoto : undefined}
        />
      )}
    </div>
  );
}
