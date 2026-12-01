// B 站 Toy JS SDK，只写了用到的几个
interface ToySDK {
  isSupport(ability: string): Promise<boolean>;
  getCloudStorage(keys?: string[]): Promise<Record<string, string>>;
  setCloudStorage(items: Record<string, string>): Promise<void>;
  removeCloudStorage(keys: string[]): Promise<void>;
  getContainerState(): Promise<{safeArea: {top: number; right: number; bottom: number; left: number}}>;
  onContainerChange(l: (s: {safeArea: {top: number; right: number; bottom: number; left: number}}) => void): () => void;
}
interface Window {
  toy?: ToySDK;
}
