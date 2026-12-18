// จุดสามจุดกะพริบ ใช้กับ "… กำลังพิมพ์"
export default function TypingDots() {
  return (
    <span className="inline-flex flex-shrink-0 items-center gap-0.5" aria-hidden="true">
      {[0, 200, 400].map((d) => (
        <span key={d} className="h-1 w-1 animate-pulse rounded-full bg-current" style={{ animationDelay: `${d}ms` }} />
      ))}
    </span>
  );
}
