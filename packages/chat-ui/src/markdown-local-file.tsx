import type { ReactNode } from "react";
import { createContext, useContext } from "react";
import type { LocalFileTarget } from "./local-links";

export type LocalFileOpener = {
  /** 左键默认在右侧分屏抽屉中预览本地文件 */
  onPreview: (target: LocalFileTarget) => void;
  onOpen?: (target: LocalFileTarget) => void;
  onReveal?: (target: LocalFileTarget) => void;
  onOpenInEditor?: (target: LocalFileTarget) => void;
};

const LocalFileOpenerContext = createContext<LocalFileOpener | null>(null);

export function LocalFileOpenerProvider({
  value,
  children,
}: {
  value: LocalFileOpener;
  children: ReactNode;
}) {
  return (
    <LocalFileOpenerContext.Provider value={value}>{children}</LocalFileOpenerContext.Provider>
  );
}

export function useLocalFileOpener(): LocalFileOpener | null {
  return useContext(LocalFileOpenerContext);
}
