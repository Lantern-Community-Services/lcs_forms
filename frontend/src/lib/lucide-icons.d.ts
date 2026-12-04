// lucide-react ships one module per icon (dist/esm/icons/<name>.js) but types only its index.
// formIconLoaders.ts imports single icons by path, so they load one at a time.
declare module "lucide-react/dist/esm/icons/*" {
  const Icon: import("lucide-react").LucideIcon;
  export default Icon;
}
