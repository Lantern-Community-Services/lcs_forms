// lucide-react ships one module per icon (dist/esm/icons/<name>.js) but types only its index.
// formIconGroups/ imports single icons by path, so each group holds only its own.
declare module "lucide-react/dist/esm/icons/*" {
  const Icon: import("lucide-react").LucideIcon;
  export default Icon;
}
