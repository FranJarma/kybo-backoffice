import {
  Children,
  Fragment,
  cloneElement,
  isValidElement,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import { sortByName } from "@/lib/name-order";

type OptionProps = {
  children?: ReactNode;
  label?: string;
  value?: string | number;
};
function optionText(children: ReactNode): string {
  return Children.toArray(children)
    .map((child) =>
      isValidElement<OptionProps>(child)
        ? optionText(child.props.children)
        : String(child),
    )
    .join("");
}
function flattenOptions(
  children: ReactNode,
  prefix = "",
): ReactElement<OptionProps>[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement<OptionProps>(child)) return [];
    const key = prefix + child.key;
    if (child.type === Fragment)
      return flattenOptions(child.props.children, key + "/");
    return [cloneElement(child, { key })];
  });
}
function orderedOptions(
  children: ReactNode,
  pinnedValues: readonly string[],
): ReactNode[] {
  const rows = flattenOptions(children).map((child) => {
    const name = child.props.label ?? optionText(child.props.children);
    return {
      id: String(child.props.value ?? name),
      name,
      child:
        child.type === "optgroup"
          ? cloneElement(
              child,
              {},
              orderedOptions(child.props.children, pinnedValues),
            )
          : child,
    };
  });
  const pinned = rows
    .filter((row) => pinnedValues.includes(row.id))
    .sort((a, b) => pinnedValues.indexOf(a.id) - pinnedValues.indexOf(b.id));
  const others = sortByName(
    rows.filter((row) => !pinnedValues.includes(row.id)),
  );
  return [...pinned, ...others].map((row) => row.child);
}
export function Select({
  children,
  optionOrder = "name",
  pinnedValues = ["", "all", "none"],
  ...props
}: ComponentProps<"select"> & {
  optionOrder?: "name" | "preserve";
  pinnedValues?: readonly string[];
}) {
  return (
    <select {...props}>
      {optionOrder === "preserve"
        ? children
        : orderedOptions(children, pinnedValues)}
    </select>
  );
}
