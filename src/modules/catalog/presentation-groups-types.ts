export type PresentationUnit = "g" | "ml" | "unit";
export type PresentationMember = {
  id: string;
  revision: number;
  itemId: string;
  itemName: string;
};
export type PresentationGroup = {
  key: string;
  name: string;
  supplierId: string;
  supplierName: string;
  baseQuantity: string;
  baseUnit: PresentationUnit;
  archived: boolean;
  members: PresentationMember[];
};
export type PresentationWorkspace = {
  groups: PresentationGroup[];
  items: { id: string; name: string; baseUnit: PresentationUnit }[];
  suppliers: { id: string; name: string }[];
  canManage: boolean;
};
