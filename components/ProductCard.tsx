'use client'

import { useState } from 'react'
import Image from 'next/image'

export interface Product {
  id: string
  name: string
  description?: string
  price: number
  imageUrl?: string
  category: string
  ingredients: string[]
  available: boolean
  bestseller?: boolean
  size?: string | null
}

interface ProductCardProps {
  product: Product
  onAddToCart: (product: Product) => void
  index?: number
}

function isValidImageSrc(src?: string | null): src is string {
  if (!src || typeof src !== 'string') return false
  const trimmed = src.trim()
  return (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('data:image/')
  )
}

export default function ProductCard({ product, onAddToCart, index = 0 }: ProductCardProps) {
  const [imageError, setImageError] = useState(false)

  if (!product) return null

  const priceNum = Number(product.price) || 0
  const hasValidImage = !imageError && isValidImageSrc(product.imageUrl)

  return (
    <div
      className={`product-card glassmorphism rounded-2xl overflow-hidden shadow-xl hover:shadow-2xl transition-all duration-500 transform hover:-translate-y-2 ${
        product.bestseller ? 'animate-glow' : ''
      } animate-fade-in-up`}
      style={{ animationDelay: `${Math.min(index, 8) * 0.08}s` }}
    >
      <div className="relative overflow-hidden h-56 w-full bg-stone-100">
        {hasValidImage ? (
          product.imageUrl!.trim().startsWith('data:') ? (
            <img
              src={product.imageUrl!.trim()}
              alt={product.name || 'Product'}
              onError={() => setImageError(true)}
              className="w-full h-full object-cover transition-transform duration-500 hover:scale-105"
            />
          ) : (
            <Image
              src={product.imageUrl!.trim()}
              alt={product.name || 'Product'}
              fill
              sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
              className="object-cover transition-transform duration-500 hover:scale-105"
              referrerPolicy="no-referrer"
              unoptimized
              onError={() => setImageError(true)}
            />
          )
        ) : (
          <div className="w-full h-full flex items-center justify-center text-amber-900/30 text-4xl">
            🥐
          </div>
        )}
        {product.bestseller && (
          <div className="absolute top-4 left-4 z-10 bg-gradient-to-r from-amber-600 to-orange-600 text-white px-4 py-1 rounded-full text-sm font-semibold shadow-lg">
            Best Seller
          </div>
        )}
      </div>
      <div className="p-6">
        <div className="flex items-center gap-2 mb-2">
          <span className="text-sm text-amber-700 font-medium">{product.category || 'Pastry'}</span>
          {product.size && (
            <span className="inline-flex items-center gap-1 bg-sky-50 text-sky-700 border border-sky-200 text-[11px] font-bold px-2 py-0.5 rounded-full">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />
              </svg>
              {product.size}
            </span>
          )}
        </div>
        <h3 className="text-xl font-semibold text-stone-800 mb-2">{product.name || 'Pastry Item'}</h3>
        {product.description && (
          <p className="text-stone-600 mb-4 text-sm line-clamp-2">{product.description}</p>
        )}
        <div className="flex items-center justify-between">
          <span className="text-3xl font-bold bg-gradient-to-r from-amber-600 to-orange-600 bg-clip-text text-transparent">
            GH₵{priceNum.toFixed(2)}
          </span>
          <button
            onClick={() => onAddToCart(product)}
            disabled={!product.available}
            className="bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 text-white px-5 py-2.5 rounded-full font-medium shadow-lg hover:shadow-xl transition-all duration-300 hover:scale-105 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
          >
            {product.available ? 'Add to Cart' : 'Out of Stock'}
          </button>
        </div>
      </div>
    </div>
  )
}