import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { recordVerifiedPayment, transactionMatchesOrder, verifyPaystackTransaction } from '@/lib/paystack-payment'
import { hasAdminSession } from '@/lib/auth'
import { getOrderByIdFromSupabase, updateOrderStatusInSupabase } from '@/lib/supabase-service'

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!(await hasAdminSession())) {
      return NextResponse.json({ error: 'Admin authentication required' }, { status: 401 })
    }

    const { id } = await params
    let order: any = null
    try {
      order = await prisma.order.findUnique({
        where: { id },
        include: { items: { include: { product: true } } },
      })
    } catch (prismaErr) {
      console.warn('[Order GET by ID] Prisma query note, checking Supabase:', prismaErr)
    }

    if (!order) {
      order = await getOrderByIdFromSupabase(id)
    }

    if (!order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 })
    }

    return NextResponse.json(order)
  } catch (error) {
    console.error('Error fetching order by ID:', error)
    return NextResponse.json({ error: 'Failed to fetch order' }, { status: 500 })
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!(await hasAdminSession())) {
      return NextResponse.json({ error: 'Admin authentication required' }, { status: 401 })
    }

    const { id } = await params
    const body = await request.json().catch(() => ({}))

    const verifyOnly = Boolean(body?.verifyOnly)
    const status = body?.status || (verifyOnly ? 'CONFIRMED' : undefined)
    if (!status) {
      return NextResponse.json({ error: 'Missing status' }, { status: 400 })
    }

    const validStatuses = ['PENDING', 'CONFIRMED', 'PREPARING', 'READY', 'DELIVERED', 'CANCELLED'] as const
    if (!validStatuses.includes(status)) {
      return NextResponse.json({ error: 'Invalid order status' }, { status: 400 })
    }

    let order: any = null
    try {
      order = await prisma.order.findUnique({ where: { id } })
    } catch (prismaErr) {
      console.warn('[Order PUT] Prisma query note, checking Supabase:', prismaErr)
    }

    if (!order) {
      order = await getOrderByIdFromSupabase(id)
    }

    if (!order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 })
    }

    const fulfillmentStages = ['CONFIRMED', 'PREPARING', 'READY', 'DELIVERED']
    let paymentVerified = Boolean(order.paystackTransactionId && order.paidAt)

    if (fulfillmentStages.includes(status)) {
      if (!order.paystackReference) {
        return NextResponse.json(
          { error: 'No Paystack payment reference found. Customer must complete payment before processing.' },
          { status: 409 }
        )
      }

      // Check Paystack directly to confirm money has landed before advancing to the next stage
      const transaction = await verifyPaystackTransaction(order.paystackReference)
      if (transaction) {
        if (transaction.status !== 'success') {
          return NextResponse.json(
            {
              error: `Paystack transaction not completed (status: ${transaction.status || 'unpaid'}). Money has not landed yet.`,
              paystackStatus: transaction.status || 'unknown',
            },
            { status: 409 }
          )
        }

        if (!transactionMatchesOrder(transaction, order.paystackReference, order)) {
          return NextResponse.json(
            { error: 'Paystack transaction amount or customer details do not match this order.' },
            { status: 409 }
          )
        }

        if (!paymentVerified) {
          paymentVerified = await recordVerifiedPayment(order.paystackReference, order.id, transaction)
          if (!paymentVerified) {
            return NextResponse.json(
              { error: 'Payment verified on Paystack, but failed to record locally; order remains unconfirmed.' },
              { status: 409 }
            )
          }
        }
      } else if (!paymentVerified) {
        return NextResponse.json(
          { error: 'Could not confirm Paystack payment. Please verify the transaction completed before processing.' },
          { status: 409 }
        )
      }
    }

    let updated: any = null
    try {
      updated = await prisma.order.update({
        where: { id },
        data: { status },
        include: { items: { include: { product: true } } },
      })
    } catch (prismaUpdateErr) {
      console.warn('[Order PUT] Prisma update note, updating in Supabase:', prismaUpdateErr)
    }

    await updateOrderStatusInSupabase(id, status)

    if (!updated) {
      updated = await getOrderByIdFromSupabase(id)
    }

    // Notify customer of order status update via Resend
    if (updated && status !== order.status) {
      try {
        const { sendOrderStatusUpdateEmail } = await import('@/lib/email')
        const emailResult = await sendOrderStatusUpdateEmail(updated, status, body.customerNote || body.statusNote)
        if (!emailResult.success) console.warn('[Resend] Status update email failed:', emailResult.error)
      } catch (emailErr) {
        console.warn('[Resend] Status update notification error:', emailErr)
      }
    }

    return NextResponse.json(updated || { id, status, success: true })
  } catch (error) {
    console.error('Error updating order status:', error)
    return NextResponse.json({ error: 'Failed to update order' }, { status: 500 })
  }
}

