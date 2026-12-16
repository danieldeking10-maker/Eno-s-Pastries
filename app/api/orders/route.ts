import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { saveOrderToSupabase, getProducts, getOrdersFromSupabase } from '@/lib/supabase-service';
import { hasAdminSession } from '@/lib/auth';
import { sendOrderConfirmationEmail, sendAdminOrderNotification } from '@/lib/email';
import crypto from 'crypto';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const email = searchParams.get('email')?.trim()
    const phone = searchParams.get('phone')?.trim()
    const query = searchParams.get('query')?.trim() || searchParams.get('search')?.trim()
    const isAdmin = await hasAdminSession()

    if (!isAdmin && !email && !phone && !query) {
      return NextResponse.json({ error: 'Admin authentication required' }, { status: 401 })
    }

    // Prevent non-admin enumeration of customer orders using short/wildcard queries
    if (!isAdmin) {
      const lookupVal = email || phone || query || ''
      if (lookupVal.length < 5) {
        return NextResponse.json(
          { error: 'Please provide a full email address, phone number, or order ID' },
          { status: 400 }
        )
      }
    }

    let where: any = undefined

    if (isAdmin) {
      if (email && phone) {
        where = {
          OR: [
            { customerEmail: { contains: email } },
            { customerPhone: { contains: phone } },
          ],
        }
      } else if (email) {
        where = { customerEmail: { contains: email } }
      } else if (phone) {
        where = { customerPhone: { contains: phone } }
      } else if (query) {
        where = {
          OR: [
            { customerEmail: { contains: query } },
            { customerPhone: { contains: query } },
            { customerName: { contains: query } },
            { id: { contains: query } },
            { paystackReference: { contains: query } },
          ],
        }
      }
    } else {
      // Non-admin customers must match exact email, exact phone, or exact order ID
      if (email && phone) {
        where = {
          OR: [
            { customerEmail: email },
            { customerPhone: phone },
          ],
        }
      } else if (email) {
        where = { customerEmail: email }
      } else if (phone) {
        where = { customerPhone: phone }
      } else if (query) {
        where = {
          OR: [
            { customerEmail: query },
            { customerPhone: query },
            { id: query },
          ],
        }
      }
    }

    let orders: any[] = []
    let prismaSuccess = false
    try {
      orders = await prisma.order.findMany({
        where,
        include: { items: { include: { product: true } } },
        orderBy: { createdAt: 'desc' },
      })
      prismaSuccess = true
    } catch (prismaErr) {
      console.warn('[Orders GET] Prisma query note, attempting Supabase fallback:', prismaErr)
    }

    if (!prismaSuccess) {
      orders = await getOrdersFromSupabase({
        email: email || undefined,
        phone: phone || undefined,
        query: query || undefined,
        isAdmin,
      })
    }

    return NextResponse.json(orders)
  } catch (error) {
    console.error('Error fetching orders:', error)
    return NextResponse.json({ error: 'Failed to fetch orders' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const rawItems = Array.isArray(body?.items) ? body.items : [];

    if (rawItems.length === 0) {
      return NextResponse.json({ error: 'Order must include at least one item' }, { status: 400 });
    }

    const itemsToCreate = [];
    let allProducts: any[] = []
    try {
      allProducts = await prisma.product.findMany();
    } catch {}
    if (allProducts.length === 0) {
      allProducts = await getProducts();
    }

    for (const item of rawItems) {
      let pid = item.productId || item.id;
      let matched = allProducts.find(p => p.id === pid);
      if (!matched && item.name) {
        matched = allProducts.find(p => p.name.toLowerCase() === String(item.name).toLowerCase());
      }
      if (!matched) {
        return NextResponse.json({ error: 'One or more products are no longer available' }, { status: 400 });
      }

      const quantity = Number(item.quantity)
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
        return NextResponse.json({ error: 'Each product quantity must be a whole number from 1 to 100' }, { status: 400 });
      }

      itemsToCreate.push({
        productId: matched.id,
        quantity,
        price: Number(matched.price) || 0,
      });
    }

    if (itemsToCreate.length === 0) {
      return NextResponse.json({ error: 'No valid products found for order' }, { status: 400 });
    }

    // Wholesale pricing: orders with more than 15 total quantity receive an automatic 10% wholesale discount
    const totalQuantity = itemsToCreate.reduce((sum, item) => sum + item.quantity, 0)
    const isWholesaleQuantity = totalQuantity > 15
    const effectiveOrderType = isWholesaleQuantity ? 'WHOLESALE' : (body.orderType === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL')
    const rawSubtotal = itemsToCreate.reduce((sum, item) => sum + item.price * item.quantity, 0)
    const wholesaleDiscount = isWholesaleQuantity ? Math.round(rawSubtotal * 0.10 * 100) / 100 : 0
    const totalAmount = Math.round((rawSubtotal - wholesaleDiscount) * 100) / 100

    let order: any = null
    try {
      order = await prisma.order.create({
        data: {
          totalAmount,
          status: 'PENDING',
          orderType: effectiveOrderType,
          deliveryType: body.deliveryType ?? 'PICKUP',
          deliveryAddress: body.deliveryAddress,
          deliveryDate: body.deliveryDate ? new Date(body.deliveryDate) : null,
          customerName: body.customerName || 'Customer',
          customerEmail: body.customerEmail || '',
          customerPhone: body.customerPhone || '',
          customerNote: body.customerNote || null,
          items: {
            create: itemsToCreate,
          },
        },
        include: { items: { include: { product: true } } },
      });
    } catch (prismaCreateErr) {
      console.warn('[Orders POST] Prisma create note, creating via Supabase:', prismaCreateErr)
    }

    if (!order) {
      const generatedId = crypto.randomUUID()
      const fallbackOrderData = {
        id: generatedId,
        totalAmount,
        status: 'PENDING',
        orderType: effectiveOrderType,
        deliveryType: body.deliveryType ?? 'PICKUP',
        deliveryAddress: body.deliveryAddress,
        deliveryDate: body.deliveryDate ? new Date(body.deliveryDate) : null,
        customerName: body.customerName || 'Customer',
        customerEmail: body.customerEmail || '',
        customerPhone: body.customerPhone || '',
        customerNote: body.customerNote || null,
        createdAt: new Date(),
      }
      await saveOrderToSupabase(fallbackOrderData, itemsToCreate)
      order = {
        ...fallbackOrderData,
        items: itemsToCreate.map((item) => {
          const prod = allProducts.find((p) => p.id === item.productId)
          return {
            id: crypto.randomUUID(),
            orderId: generatedId,
            productId: item.productId,
            quantity: item.quantity,
            price: item.price,
            product: prod || null,
          }
        }),
      }
    } else {
      try {
        await saveOrderToSupabase(order, itemsToCreate);
      } catch (e) {
        console.warn('Supabase order mirror error:', e);
      }
    }

    // Trigger transactional emails via Resend
    try {
      const emailResults = await Promise.allSettled([
        sendOrderConfirmationEmail(order),
        sendAdminOrderNotification(order),
      ])
      emailResults.forEach((result) => {
        if (result.status === 'rejected') console.warn('[Resend] Order notification failed:', result.reason)
        else if (!result.value.success) console.warn('[Resend] Order notification failed:', result.value.error)
      })
    } catch (emailErr) {
      console.warn('[Resend] Order notification dispatch error:', emailErr)
    }

    return NextResponse.json(order, { status: 201 });
  } catch (error) {
    console.error('Error creating order:', error);
    return NextResponse.json({ error: 'Failed to create order' }, { status: 500 });
  }
}
