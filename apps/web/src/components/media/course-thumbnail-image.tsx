"use client";

import Image, { type ImageProps } from "next/image";
import { useState } from "react";
import type { CourseThumbnail } from "@/data/catalog";

type CourseThumbnailImageProps = Omit<ImageProps, "src" | "alt"> & {
  thumbnail: CourseThumbnail;
  alt?: string;
  compactFallback?: boolean;
};

/**
 * Keeps source thumbnails separate from editorial hero artwork. YouTube images
 * bypass Next's image transformer and use contain so the source frame is not
 * cropped, filtered or recomposed by Openbound.
 */
export function CourseThumbnailImage({
  thumbnail,
  alt = "",
  compactFallback = false,
  style,
  onError,
  ...props
}: CourseThumbnailImageProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const sourcePreserving = thumbnail.kind === "youtube-original";

  if (failedUrl === thumbnail.url) {
    return (
      <span
        className="course-thumbnail-unavailable"
        data-compact={compactFallback || undefined}
        data-thumbnail-kind={thumbnail.kind}
        role={alt ? "img" : undefined}
        aria-label={alt || undefined}
        aria-hidden={alt ? undefined : true}
      >
        <span>{compactFallback ? "이미지 표시 불가" : "이미지를 불러오지 못했습니다"}</span>
      </span>
    );
  }

  return (
    <Image
      {...props}
      src={thumbnail.url}
      alt={alt}
      unoptimized={sourcePreserving}
      data-thumbnail-kind={thumbnail.kind}
      onError={(event) => { setFailedUrl(thumbnail.url); onError?.(event); }}
      style={{
        ...style,
        objectFit: sourcePreserving ? "contain" : style?.objectFit,
        objectPosition: "center",
      }}
    />
  );
}
