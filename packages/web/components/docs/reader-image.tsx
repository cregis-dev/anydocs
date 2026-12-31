'use client';

import { useState } from 'react';
import { usePathname } from 'next/navigation';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';

import { useHydrated } from '@/components/docs/use-hydrated';
import { getDocsUiCopy, inferDocsLangFromPathname } from '@/components/docs/docs-ui-copy';
import type { ReaderImage as ImageMetadata } from '@/lib/docs/reader-images';

type ImageProps = {
  src: string;
  alt?: string;
  title?: string;
  width?: number;
  height?: number;
  image?: ImageMetadata;
  priority?: boolean;
  inline?: boolean;
};

export function ReaderImage({ src, alt = '', title, width, height, image, priority, inline }: ImageProps) {
  const hydrated = useHydrated();
  const { common } = getDocsUiCopy(inferDocsLangFromPathname(usePathname()));
  const [open, setOpen] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [originalWidth, setOriginalWidth] = useState(0);
  const [previewWidth, setPreviewWidth] = useState(0);
  const loaded = originalWidth > 0;
  const [previewFailed, setPreviewFailed] = useState(false);
  const preview = previewFailed ? undefined : image?.preview;
  const label = alt.trim() || title?.trim();
  const displayHeight = height ?? (image && width ? Math.round(width * image.height / image.width) : image?.height);

  // Keep a large original inspectable at native resolution without
  // stretching a small icon (or a cached thumbnail) to the whole viewport.
  const intrinsic = originalWidth || previewWidth;
  const fullSize = zoomed && intrinsic
    ? { className: 'block h-auto max-w-none', style: { width: `clamp(${intrinsic}px, 150vw, ${intrinsic * 2}px)` } }
    : { className: 'block max-h-[88dvh] max-w-[94vw] object-contain' };

  return (
    <Dialog.Root open={open} onOpenChange={(next) => {
      setOpen(next);
      if (next) {
        setZoomed(false);
        setFailed(false);
        setOriginalWidth(0);
        setPreviewWidth(0);
      }
    }}>
      <Dialog.Trigger
        disabled={!hydrated}
        aria-label={label ? `${common.previewImage} · ${label}` : common.previewImage}
        className={`${inline ? 'inline-block align-middle' : 'mx-auto block'} w-fit max-w-full cursor-zoom-in rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4`}
      >
        <picture>
          {preview && <source srcSet={preview} type="image/webp" />}
          <img
            src={src} alt={alt} title={title} width={width ?? image?.width} height={displayHeight}
            loading={priority ? 'eager' : 'lazy'} fetchPriority={priority ? 'high' : undefined}
            decoding={priority ? undefined : 'async'} onError={() => setPreviewFailed(true)}
            className="m-0 block h-auto max-w-full"
          />
        </picture>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/80" onClick={() => setOpen(false)} />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 z-50 grid min-h-[min(88dvh,9rem)] w-fit min-w-[min(94vw,12rem)] max-w-[94vw] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-lg bg-white shadow-xl"
          aria-describedby={undefined}
        >
          <Dialog.Title className="sr-only">{label || common.previewImage}</Dialog.Title>
          <Dialog.Close aria-label={common.closePreview} className="absolute right-2 top-2 z-10 grid size-10 place-items-center rounded-full bg-black/75 text-white focus-visible:outline-2 focus-visible:outline-offset-2">
            <X aria-hidden="true" className="size-5" />
          </Dialog.Close>
          <div className="max-h-[88dvh] max-w-[94vw] overflow-auto overscroll-contain rounded-lg">
            <button type="button" aria-label={common.zoomImage} aria-pressed={zoomed}
              onClick={() => setZoomed(!zoomed)}
              className={`grid min-h-11 min-w-11 place-items-center ${zoomed ? 'w-max cursor-zoom-out' : 'cursor-zoom-in'}`}>
              {/* Keep the existing preview visible until the original is ready. */}
              {preview && !loaded && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview} alt={alt} onLoad={(event) => setPreviewWidth(event.currentTarget.naturalWidth)} {...fullSize} />
              )}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt={alt} onLoad={(event) => setOriginalWidth(event.currentTarget.naturalWidth)} onError={() => setFailed(true)}
                {...(preview && !loaded ? { className: 'hidden' } : fullSize)} />
            </button>
            {failed && <div role="status" className="px-4 py-2 text-center text-sm text-slate-700">{common.imageUnavailable}</div>}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
