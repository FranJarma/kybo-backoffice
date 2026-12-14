import { describe, it, expect } from "vitest";
import {
  navigation,
  visibleNavigation,
  breadcrumbs,
  legacyRedirects,
  resolveNavigation,
  navigationIsActive,
  canNavigate,
} from "../src/lib/navigation";
describe("navegación por áreas", () => {
  it("pone Inicio antes del día bajo Negocio e integra las compras", () => {
    const entries = visibleNavigation({ role: "admin" });
    expect(entries.slice(0, 4).map((n) => [n.id, n.area])).toEqual([
      ["home", "Negocio"],
      ["daily-operations", "Negocio"],
      ["daily-inventory", "Negocio"],
      ["cash", "Negocio"],
    ]);
    expect(entries.some((n) => n.id === "supply-alerts")).toBe(false);
    expect(entries.find((n) => n.id === "purchases")?.label).toBe("Compras");
  });
  it("permite el Control de Inventario Diario sólo a cuentas personales de encargada y admin", () => {
    const capture = navigation.find((entry) => entry.id === "daily-inventory")!;
    expect(capture).toMatchObject({
      label: "Control de Inventario Diario",
      area: "Negocio",
      href: "/operations/inventory-control",
      access: "manager",
    });
    for (const role of ["admin", "manager"])
      expect(canNavigate(capture, { role, accountKind: "personal" })).toBe(
        true,
      );
    for (const role of ["admin", "manager", "staff"])
      expect(canNavigate(capture, { role, accountKind: "store" })).toBe(false);
    expect(canNavigate(capture, { role: "staff", catalogManager: true })).toBe(
      false,
    );
  });
  it("reserva las rutas de revisión y configuración a admin sin duplicar el menú", () => {
    for (const href of [
      "/operations/inventory-control/reviews",
      "/operations/inventory-control/settings",
    ]) {
      const entry = resolveNavigation(href)!;
      expect(
        canNavigate(entry, { role: "admin", accountKind: "personal" }),
      ).toBe(true);
      expect(canNavigate(entry, { role: "manager" })).toBe(false);
      expect(canNavigate(entry, { role: "staff", catalogManager: true })).toBe(
        false,
      );
      expect(canNavigate(entry, { role: "admin", accountKind: "store" })).toBe(
        false,
      );
      expect(
        visibleNavigation({ role: "admin" }).some((row) => row.href === href),
      ).toBe(false);
      expect(navigationIsActive("/operations/inventory-control", href)).toBe(
        true,
      );
    }
    expect(
      navigationIsActive(
        "/operations/inventory-control",
        "/operations/inventory-control/unknown",
      ),
    ).toBe(false);
  });
  it("da acceso a mínimos en inventario solo al encargado y administrador", () => {
    for (const role of ["manager", "admin"]) {
      const entry = visibleNavigation({ role }).find(
        (n) => n.href === "/inventory/replenishment",
      );
      expect(entry).toMatchObject({
        label: "Mínimos de reposición",
        area: "Inventario y compras",
        parent: "inventory",
      });
    }
    expect(
      visibleNavigation({ role: "staff", catalogManager: true }).some(
        (n) => n.href === "/inventory/replenishment",
      ),
    ).toBe(false);
    expect(
      breadcrumbs("/inventory/replenishment", { role: "manager" }).map(
        (b) => b.label,
      ),
    ).toEqual(["Inicio", "Inventario y compras", "Mínimos de reposición"]);
  });
  it("reserva sucursales y ubicaciones al administrador aunque el encargado gestione catálogo", () => {
    expect(
      visibleNavigation({ role: "admin" }).some((n) => n.id === "branches"),
    ).toBe(true);
    expect(
      visibleNavigation({ role: "manager", catalogManager: true }).some(
        (n) => n.id === "branches",
      ),
    ).toBe(false);
    expect(
      visibleNavigation({ role: "manager", catalogManager: true }).some(
        (n) => n.href === "/settings/payment-methods",
      ),
    ).toBe(false);
    expect(
      visibleNavigation({ role: "staff", catalogManager: true }).some(
        (n) => n.href === "/settings/payment-methods",
      ),
    ).toBe(false);
  });
  it("reserva la administración de usuarios exclusivamente al administrador", () => {
    expect(
      visibleNavigation({ role: "admin" }).some(
        (n) => n.href === "/settings/users",
      ),
    ).toBe(true);
    expect(
      visibleNavigation({ role: "manager" }).some(
        (n) => n.href === "/settings/users",
      ),
    ).toBe(false);
    expect(
      visibleNavigation({ role: "staff", catalogManager: true }).some(
        (n) => n.href === "/settings/users",
      ),
    ).toBe(false);
  });
  it("agrupa los dos tipos de opciones sin duplicar entradas del sidebar", () => {
    const entries = visibleNavigation({ role: "admin" });
    expect(entries.find((n) => n.id === "modifiers")?.label).toBe(
      "Grupos de opciones",
    );
    expect(entries.some((n) => n.href === "/products/combo-groups")).toBe(
      false,
    );
    expect(
      breadcrumbs("/products/combo-groups", { role: "admin" }).map(
        (b) => b.label,
      ),
    ).toEqual(["Inicio", "Productos", "Productos para combos"]);
    expect(
      navigationIsActive("/products/modifiers", "/products/combo-groups"),
    ).toBe(true);
    expect(navigationIsActive("/products", "/products/combo-groups")).toBe(
      false,
    );
  });
  it("tiene rutas únicas y resuelve sólo la pantalla exacta", () => {
    expect(new Set(navigation.map((n) => n.href)).size).toBe(navigation.length);
    expect(resolveNavigation("/products/recipes")?.id).toBe("recipes");
    expect(resolveNavigation("/products/unknown")).toBeUndefined();
  });
  it("ubica los modificadores bajo productos", () => {
    expect(
      breadcrumbs("/products/modifiers", { role: "admin" }).map((b) => b.label),
    ).toEqual(["Inicio", "Productos", "Modificadores"]);
  });
  it("personal no recibe enlaces restringidos", () => {
    expect(visibleNavigation({ role: "staff" }).map((n) => n.id)).toEqual([
      "daily-operations",
      "cash",
      "sales",
      "tables",
      "kitchen",
      "production",
      "attendance",
    ]);
    expect(
      breadcrumbs("/sales/tables", { role: "staff" }).map((b) => b.href),
    ).not.toContain("/");
  });
  it("gestión de catálogo no habilita inventario operativo", () => {
    const ids = visibleNavigation({ role: "staff", catalogManager: true }).map(
      (n) => n.id,
    );
    expect(ids).toContain("recipes");
    expect(ids).toContain("production");
    expect(ids).not.toContain("inventory");
    expect(
      breadcrumbs("/inventory/items", {
        role: "staff",
        catalogManager: true,
      }).some((b) => b.href === "/inventory"),
    ).toBe(false);
  });
  it("permite llegar a Caja pero reserva su configuración al administrador", () => {
    for (const role of ["staff", "manager", "admin"])
      expect(
        visibleNavigation({ role }).some((n) => n.href === "/finance/cash"),
      ).toBe(true);
    expect(
      visibleNavigation({ role: "admin" }).some(
        (n) => n.href === "/settings/cash",
      ),
    ).toBe(true);
    for (const role of ["staff", "manager"])
      expect(
        visibleNavigation({ role }).some((n) => n.href === "/settings/cash"),
      ).toBe(false);
  });
  it("todas las redirecciones terminan en rutas canónicas", () => {
    for (const r of legacyRedirects) {
      expect(resolveNavigation(r.destination)).toBeDefined();
      expect(r.source).not.toBe(r.destination);
      expect(r.permanent).toBe(true);
    }
  });
});
