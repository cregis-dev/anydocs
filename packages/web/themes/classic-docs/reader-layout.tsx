// Keep the layout on the server. Search, sidebar and header controls resolve
// the current pathname within their own client boundaries.

import { type CSSProperties } from 'react';
import Link from 'next/link';

import { getDocsUiCopy } from '@/components/docs/docs-ui-copy';
import { DocsSidebar } from '@/components/docs/sidebar';
import { DocsReaderColumns } from '@/components/docs/docs-reader-columns';
import { ClassicMobileNavigation } from '@/themes/classic-docs/mobile-navigation';
import { buildClassicNavLinks, coversAllGroups } from '@/lib/themes/classic-nav';
import { ClassicTopNavigation } from '@/themes/classic-docs/top-navigation';
import type { DocsThemeReaderLayoutProps } from '@/lib/themes/types';
import { CLASSIC_DOCS_THEME_CLASS_NAME } from '@/themes/classic-docs/manifest';
import { ClassicDocsSearchAskSlot } from '@/themes/classic-docs/search-ask-slot';

function getClassicDocsThemeStyle(siteTheme: DocsThemeReaderLayoutProps['siteTheme']) {
  const colors = siteTheme.colors ?? {};
  const style: CSSProperties & Record<string, string> = {};

  if (colors.primary) style['--classic-primary'] = colors.primary;
  if (colors.primaryForeground) style['--classic-primary-foreground'] = colors.primaryForeground;
  if (colors.accent) style['--classic-accent'] = colors.accent;
  if (colors.accentForeground) style['--classic-accent-foreground'] = colors.accentForeground;
  if (colors.sidebarActive) style['--classic-sidebar-active'] = colors.sidebarActive;
  if (colors.sidebarActiveForeground) {
    style['--classic-sidebar-active-foreground'] = colors.sidebarActiveForeground;
  }

  return style;
}

const ASK_BACKEND_URL = (process.env.NEXT_PUBLIC_ANYDOCS_ASK_URL ?? '').trim();

export function ClassicDocsReaderLayout({
  children,
  lang,
  availableLanguages,
  nav,
  pages,
  searchFindHref,
  searchIndexHref,
  projectName,
  siteTheme,
  siteNavigation,
}: DocsThemeReaderLayoutProps) {
  const copy = getDocsUiCopy(lang);
  const configuredSiteTitle = siteTheme.branding?.siteTitle?.trim();
  const homeLabel = siteTheme.branding?.homeLabel ?? copy.sidebar.homeLabel;
  const logoSrc = siteTheme.branding?.logoSrc;
  const logoAlt = siteTheme.branding?.logoAlt;
  const siteTitle = configuredSiteTitle ?? projectName?.trim() ?? (!logoSrc ? 'Anydocs Docs' : '');
  const showSearch = siteTheme.chrome?.showSearch ?? true;
  const themeStyle = getClassicDocsThemeStyle(siteTheme);

  const links = buildClassicNavLinks(siteNavigation?.topNav, lang, nav, pages);
  const searchSlot = (
    <ClassicDocsSearchAskSlot
      lang={lang}
      pages={pages}
      findHref={searchFindHref}
      indexHref={searchIndexHref}
      documentationName={siteTitle}
      endpointBaseUrl={ASK_BACKEND_URL}
    />
  );

  const classicSidebarProps = {
    lang,
    nav,
    pages,
    searchFindHref,
    searchIndexHref,
    homeLabel,
    showHomeLink: false,
    linkGroupPages: true,
    scopeToActiveGroup: coversAllGroups(nav, links),
    showSearch,
    availableLanguages,
    showLanguageSwitcher: true,
    branding: {
      siteTitle,
      logoSrc,
      logoAlt,
    },
    brandTitleClassName: 'text-[18px] font-semibold leading-6 tracking-[-0.02em]',
    searchPanel: searchSlot,
    groupSummaryClassName: 'rounded-md px-2 py-1.5',
    nestedGroupSummaryClassName: 'rounded-md px-2.5 py-1.5',
    groupTitleClassName: 'text-[13px] font-medium tracking-normal',
    groupBranchClassName: 'ml-2.5 mt-1.5 pl-2.5',
    linkClassName: 'px-2.5 py-1.5 text-[13px]',
    activeLinkClassName: 'rounded-none border-l-[3px] bg-transparent px-2.5 py-1.5 text-[13px]',
    inactiveLinkClassName: 'rounded-none border-l-[3px] px-2.5 py-1.5 text-[13px]',
    languageTriggerClassName: 'h-9 rounded-md px-3.5 text-[13px]',
    languageContentClassName: 'rounded-lg p-1.5',
    languageItemClassName: 'rounded-md py-2.5 pl-8 pr-3.5 text-[13px] font-medium',
  } as const;

  return (
    <div
      className={`${CLASSIC_DOCS_THEME_CLASS_NAME} min-h-dvh bg-fd-background text-fd-foreground`}
      style={themeStyle}
    >
      <DocsReaderColumns
        gridClassName="mx-auto max-w-[1440px] lg:grid lg:min-h-dvh lg:grid-cols-[288px_minmax(0,1fr)]"
        sidebarColumn={
          <div className="hidden lg:col-start-1 lg:!block">
            <DocsSidebar {...classicSidebarProps} className="sticky top-0 h-dvh" />
          </div>
        }
      >
        <div className="min-w-0 bg-fd-background lg:col-start-2">
          <div className="sticky top-0 z-30 border-b border-fd-border bg-fd-background lg:hidden">
            <div className="flex items-center justify-between px-4 py-3">
              <Link href={`/${lang}`} className="min-w-0">
                <span className="flex min-w-0 items-center gap-3">
                  {logoSrc ? (
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-fd-border bg-fd-card">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={logoSrc}
                        alt={logoAlt ?? (siteTitle ? `${siteTitle} logo` : copy.common.projectLogoAlt)}
                        className="h-full w-full object-contain"
                      />
                    </span>
                  ) : null}
                  {siteTitle ? (
                    <span className="truncate text-[15px] font-semibold leading-none tracking-[-0.01em] text-fd-foreground">
                      {siteTitle}
                    </span>
                  ) : null}
                </span>
              </Link>

              <ClassicMobileNavigation lang={lang} themeStyle={themeStyle}>
                <DocsSidebar {...classicSidebarProps} className="h-full border-r-0 bg-fd-card" />
              </ClassicMobileNavigation>
            </div>
          </div>

          {links.length > 0 && <ClassicTopNavigation links={links} nav={nav} lang={lang} pages={pages} />}
          <main className="min-w-0">{children}</main>
        </div>
      </DocsReaderColumns>
    </div>
  );
}
