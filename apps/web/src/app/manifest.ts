import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Openbound Academy",
    short_name: "Openbound",
    description:
      "대학과 대학원이 공식 공개한 강의를 발견하고 질서 있게 학습하는 비영리 플랫폼",
    start_url: "/",
    display: "standalone",
    background_color: "#f5f5f7",
    theme_color: "#f5f5f7",
    lang: "ko-KR",
    categories: ["education"],
  };
}
