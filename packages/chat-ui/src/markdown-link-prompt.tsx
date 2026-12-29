import type { ReactNode } from "react";
import { createContext, useContext, useMemo, useState } from "react";
import type { TrustedLinkSites } from "./markdown";
import { markdownLinkSite } from "./markdown";

type MarkdownLinkCopy = {
  title: string;
  cancel: string;
  open: string;
  alwaysOpen: (site: string) => string;
  /** Trust a site until the app window closes. */
  sessionOpen: (site: string) => string;
};

const defaultMarkdownLinkCopy: MarkdownLinkCopy = {
  title: "Open external link?",
  cancel: "Cancel",
  open: "Open",
  alwaysOpen: (site) => `Always open ${site}`,
  sessionOpen: (site) => `Allow ${site} for this session`,
};

type MarkdownLinkTrust = {
  /** Sites the reader opens without the prompt. */
  sites: TrustedLinkSites;
  /** 是否对所有非信任外链弹出确认框；设为 false 时仅拦截可疑链接 */
  confirmExternalLinks: boolean;
  /** Saves a link's site as trusted; null where the app cannot. A failed save is ignored. */
  trust: ((url: string) => void) | null;
  /** Trusts a link's site for this app session, without saving it. */
  trustSession: ((url: string) => void) | null;
};

const CopyContext = createContext<MarkdownLinkCopy>(defaultMarkdownLinkCopy);
const OriginContext = createContext<string | null>(null);
const TrustContext = createContext<MarkdownLinkTrust>({
  sites: [],
  confirmExternalLinks: true,
  trust: null,
  trustSession: null,
});

export function MarkdownLinkPromptProvider({
  copy = defaultMarkdownLinkCopy,
  appOrigin = null,
  trustedSites = [],
  confirmExternalLinks = true,
  trustSite,
  children,
}: {
  copy?: MarkdownLinkCopy;
  appOrigin?: string | null;
  trustedSites?: TrustedLinkSites;
  /** 是否默认弹窗确认外链；桌面客户端设为 false 后常规外链直接打开 */
  confirmExternalLinks?: boolean;
  /** Saves the site of a link the reader chose to always open. */
  trustSite?: (url: string) => unknown;
  children: ReactNode;
}) {
  const [sessionSites, setSessionSites] = useState<readonly string[]>([]);
  const trust = useMemo<MarkdownLinkTrust>(
    () => ({
      sites:
        trustedSites !== "all" && sessionSites.length
          ? Array.from(new Set([...trustedSites, ...sessionSites]))
          : trustedSites,
      confirmExternalLinks,
      trust: trustSite
        ? (url) => {
            // The link opens either way; a site that failed to save asks again next time.
            void Promise.resolve()
              .then(() => trustSite(url))
              .catch(() => undefined);
          }
        : null,
      trustSession: (url) => {
        const site = markdownLinkSite(url);
        if (site)
          setSessionSites((current) => (current.includes(site) ? current : [...current, site]));
      },
    }),
    [confirmExternalLinks, sessionSites, trustedSites, trustSite],
  );
  return (
    <CopyContext.Provider value={copy}>
      <OriginContext.Provider value={appOrigin}>
        <TrustContext.Provider value={trust}>{children}</TrustContext.Provider>
      </OriginContext.Provider>
    </CopyContext.Provider>
  );
}

export function useMarkdownLinkCopy() {
  return useContext(CopyContext);
}

export function useMarkdownLinkAppOrigin() {
  return useContext(OriginContext);
}

export function useMarkdownLinkTrust() {
  return useContext(TrustContext);
}
