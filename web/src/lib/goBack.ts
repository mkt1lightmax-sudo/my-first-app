import type { NavigateFunction } from "react-router-dom";

// กลับหน้าก่อนหน้าในแอป — ถ้าเปิดหน้านี้มาตรงๆ (ลิงก์/แจ้งเตือน) ไม่มีหน้าก่อน ให้ไปหน้าที่กำหนดแทน
export function goBack(navigate: NavigateFunction, fallback: string) {
  if ((window.history.state?.idx ?? 0) > 0) navigate(-1);
  else navigate(fallback, { replace: true });
}
