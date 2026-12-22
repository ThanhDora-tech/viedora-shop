import { PrismaErrorValues } from '@common/constants/prisma.constant';
import {
  CreateRefundRequest,
  GetManyRefundsRequest,
  GetManyRefundsResponse,
  GetRefundRequest,
  RefundResponse,
  UpdateRefundStatusRequest,
} from '@common/interfaces/models/payment';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { RefundRepository } from '../repositories/refund.repository';

@Injectable()
export class RefundService {
  constructor(private readonly refundRepository: RefundRepository) {}

  async list(data: GetManyRefundsRequest): Promise<GetManyRefundsResponse> {
    const refunds = await this.refundRepository.list(data);
    if (refunds.totalItems === 0) {
      throw new NotFoundException('Error.RefundsNotFound');
    }

    return refunds;
  }

  async getOne(data: GetRefundRequest): Promise<RefundResponse> {
    const refund = await this.refundRepository.getOne(data);
    if (!refund) {
      throw new NotFoundException('Error.RefundNotFound');
    }

    return refund;
  }

  async create({
    processId,
    ...data
  }: CreateRefundRequest): Promise<RefundResponse> {
    return this.refundRepository.create(data);
  }

  async updateStatus(data: UpdateRefundStatusRequest): Promise<RefundResponse> {
    const reopening = data.status === 'PENDING';
    const reason = data.reopenReason?.trim();
    if (reopening && (!reason || reason.length > 500)) {
      throw new BadRequestException('Error.RefundReopenReasonRequired');
    }
    if (
      !data.updatedById ||
      data.updatedById !== process.env.PROJECT_OWNER_USER_ID
    ) {
      throw new ForbiddenException('Error.RefundActionForbidden');
    }
    if (!reopening && !['APPROVED', 'REJECTED'].includes(data.status)) {
      throw new BadRequestException('Error.InvalidRefundStatus');
    }
    // Old clients may decide the initial request only. Once reopened, an
    // earlier approval must not apply to the new review cycle.
    const version = data.expectedVersion ?? (reopening ? -1 : 0);
    if (!Number.isSafeInteger(version) || version < 0) {
      throw new BadRequestException('Error.InvalidRefundVersion');
    }
    try {
      return await this.refundRepository.updateStatus({
        ...data,
        updatedById: data.updatedById,
        expectedVersion: version,
        reopenReason: reopening ? reason : undefined,
      });
    } catch (error) {
      if (error.code === PrismaErrorValues.RECORD_NOT_FOUND) {
        throw new NotFoundException('Error.RefundNotFound');
      }

      throw error;
    }
  }
}
