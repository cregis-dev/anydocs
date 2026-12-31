'use client';

import { useState, type CSSProperties, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { Menu } from 'lucide-react';

import { getDocsUiCopy } from '@/components/docs/docs-ui-copy';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import type { DocsLang } from '@/lib/docs/types';
import { CLASSIC_DOCS_THEME_CLASS_NAME } from './manifest';

export function ClassicMobileNavigation({ lang, children, themeStyle }: {
  lang: DocsLang;
  children: ReactNode;
  themeStyle: CSSProperties;
}) {
  const pathname = usePathname();
  const [openOn, setOpenOn] = useState<string | null>(null);
  const { common } = getDocsUiCopy(lang);
  return (
    <Dialog open={openOn === pathname} onOpenChange={(open) => setOpenOn(open ? pathname : null)}>
      <DialogTrigger asChild>
        <Button variant="secondary" size="icon" className="size-9 rounded-md border-fd-border bg-fd-background shadow-none">
          <Menu className="size-4" />
          <span className="sr-only">{common.openNavigation}</span>
        </Button>
      </DialogTrigger>
      <DialogContent
        className={`${CLASSIC_DOCS_THEME_CLASS_NAME} left-0 top-0 h-dvh max-w-[21rem] translate-x-0 translate-y-0 rounded-none border-r border-fd-border bg-fd-background p-0 text-fd-foreground shadow-none sm:rounded-none`}
        style={themeStyle}
        onClick={(event) => {
          const link = event.target instanceof Element && event.target.closest('a[href]');
          if (link && !link.hasAttribute('target') && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
            setOpenOn(null);
          }
        }}
      >
        <DialogTitle className="sr-only">{common.documentationNavigation}</DialogTitle>
        <DialogDescription className="sr-only">{common.navigationDialogDescription}</DialogDescription>
        {children}
      </DialogContent>
    </Dialog>
  );
}
