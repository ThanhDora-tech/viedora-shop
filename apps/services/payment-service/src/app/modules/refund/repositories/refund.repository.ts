import { PaginationConfiguration } from '@common/configurations/pagination.config';
import {
  CreateRefundRequest,
  GetManyRefundsRequest,
  GetRefundRequest,
  UpdateRefundStatusRequest,
} from '@common/interfaces/models/payment';
import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '../../../../generated/prisma-client/client';
import { PrismaService } from '../../../prisma/prisma.service';

@Injectable()
export class RefundRepository {
  constructor(private readonly prismaService: PrismaService) {}

  async list(data: GetManyRefundsRequest) {
    const page = data.page || PaginationConfiguration.DEFAULT_PAGE_PAGINATION;
    const limit =
      data.limit || PaginationConfiguration.DEFAULT_LIMIT_PAGINATION;
    const skip = (page - 1) * limit;

    const whereClause: Prisma.RefundWhereInput = {
      userId: data.userId || undefined,
      orderId: data.orderId || undefined,
      status: data.status || undefined,
      deletedAt: null,
    };

    const [totalItems, refunds] = await Promise.all([
      this.prismaService.refund.count({
        where: whereClause,
      }),
      this.prismaService.refund.findMany({
        where: whereClause,
        include: {
          history: {
            // A rejection may predate the history table. Its reopen event
            // still records the previous state.
            where: { OR: [{ to: 'REJECTED' }, { from: 'REJECTED' }] },
            select: { version: true },
            take: 1,
          },
        },
        skip,
        take: limit,
        orderBy: {
          createdAt: 'desc',
        },
      }),
    ]);

    return {
      refunds: refunds.map(({ history, ...refund }) => ({
        ...refund,
        hasRejection: refund.status === 'REJECTED' || history.length > 0,
      })),
      page,
      limit,
      totalItems,
      totalPages: Math.ceil(totalItems / limit),
    };
  }

  getOne(data: GetRefundRequest) {
    return this.prismaService.refund.findFirst({
      where: {
        id: data.id,
        userId: data.userId || undefined,
        deletedAt: null,
      },
    });
  }

  create(data: Omit<CreateRefundRequest, 'processId'>) {
    return this.prismaService.refund.create({
      data,
    });
  }

  updateStatus(
    data: UpdateRefundStatusRequest & {
      updatedById: string;
      expectedVersion: number;
    },
  ) {
    const reopening = data.status === 'PENDING';
    const from = reopening ? 'REJECTED' : 'PENDING';
    return this.prismaService.$transaction(
      async (tx) => {
        if (reopening || data.status === 'APPROVED') {
          const refund = await tx.refund.findUnique({
            where: { id: data.id, deletedAt: null, execution: null },
            select: { orderId: true, userId: true, amount: true },
          });
          const pending =
            refund &&
            (await tx.paymentAllocation.findUnique({
              where: {
                orderId: refund.orderId,
                amount: refund.amount,
                status: 'REFUND_PENDING',
                payment: {
                  method: 'ONLINE',
                  userId: refund.userId,
                  deletedAt: null,
                },
              },
              select: { id: true, paymentId: true },
            }));
          if (!refund || !pending || refund.amount <= 0)
            throw new BadRequestException('Error.InvalidRefundTransition');
          if (data.status === 'APPROVED') {
            await tx.refundExecution.create({
              data: {
                refundId: data.id,
                version: data.expectedVersion + 1,
                orderId: refund.orderId,
                allocationId: pending.id,
                paymentId: pending.paymentId,
                amount: refund.amount,
              },
            });
          }
        }
        return tx.refund.update({
          where: {
            id: data.id,
            deletedAt: null,
            status: from,
            version: data.expectedVersion,
          },
          data: {
            status: data.status,
            version: { increment: 1 },
            updatedById: data.updatedById,
            history: {
              create: {
                version: data.expectedVersion + 1,
                from,
                to: data.status,
                actorId: data.updatedById,
                reason: data.reopenReason,
              },
            },
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }
}
