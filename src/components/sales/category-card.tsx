"use client";

import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ProductPhoto } from "@/components/products/photo";
import type { CategoryCardModel } from "./category-presentation";

export function CategoryCard({
  category,
  onSelect,
}: {
  category: CategoryCardModel;
  onSelect: () => void;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      className="pos-product-card pos-category-card"
      data-pos-category={category.id}
      aria-label={`Ver productos de ${category.name}`}
      onClick={onSelect}
    >
      <span className="pos-product-name">{category.name}</span>
      <span className="pos-category-action">
        Ver productos <ArrowRight size={15} aria-hidden="true" />
      </span>
      <span
        className="pos-product-stripes"
        aria-hidden="true"
        style={{ background: category.color }}
      />
      <span className="pos-product-photo" aria-hidden="true">
        <ProductPhoto
          id={category.imageAssetId}
          src={category.photoSrc}
          name=""
          variant="thumbnail"
          sizes="100px"
        />
      </span>
    </Button>
  );
}
