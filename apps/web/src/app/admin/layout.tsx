import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./admin.css";
export const metadata: Metadata = { title: "관리 공간", robots: { index: false, follow: false } };
export default function AdminLayout({ children }: { children: ReactNode }) { return children; }
