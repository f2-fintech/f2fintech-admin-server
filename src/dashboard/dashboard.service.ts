import { Injectable, Inject, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';

import { Status, Ticket } from 'src/tickets/entities/ticket.entity';
import { User } from 'src/users/entities/user.entity';

@Injectable()
export class DashboardService {
  constructor(
    @InjectRepository(Ticket)
    private readonly ticketRepository: Repository<Ticket>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @Inject(EntityManager) private readonly manager: EntityManager, // Inject the EntityManager
  ) { }

  private readonly logger = new Logger(DashboardService.name);

  async findAgentCount(): Promise<number> {

    return this.userRepository.count();
  }

  private applyDashboardDateRange(
    qb: any,
    status: string | null,
    start: string,
    end: string,
  ): void {
    if (status === 'disbursed') {
      qb.andWhere('ticket.disbursed_at BETWEEN :start AND :end', { start, end });
      return;
    }
    if (status === 'abnd') {
      qb.andWhere(
        '(ticket.abnd_at BETWEEN :start AND :end OR (ticket.abnd_at IS NULL AND ticket.created_at BETWEEN :start AND :end))',
        { start, end },
      );
      return;
    }
    if (status === 'approved') {
      qb.andWhere(
        '(ticket.approved_at BETWEEN :start AND :end OR (ticket.approved_at IS NULL AND ticket.created_at BETWEEN :start AND :end))',
        { start, end },
      );
      return;
    }
    if (!status) {
      qb.andWhere(
        `(
          (ticket.status = 'disbursed' AND ticket.disbursed_at BETWEEN :start AND :end)
          OR
          (ticket.status = 'abnd' AND (ticket.abnd_at BETWEEN :start AND :end OR (ticket.abnd_at IS NULL AND ticket.created_at BETWEEN :start AND :end)))
          OR
          (ticket.status = 'approved' AND (ticket.approved_at BETWEEN :start AND :end OR (ticket.approved_at IS NULL AND ticket.created_at BETWEEN :start AND :end)))
          OR
          (ticket.status NOT IN ('disbursed', 'abnd', 'approved') AND ticket.created_at BETWEEN :start AND :end)
        )`,
        { start, end },
      );
      return;
    }
    qb.andWhere('ticket.created_at BETWEEN :start AND :end', { start, end });
  }

  async findTicketsCount(id: number | number[] | null = null, status = null, date = null, month = null, year = null, companyId = null): Promise<number | { count: number; amount: number; grossAmount?: number; netAmount?: number }> {
    const where: any = {};
    const qb = this.ticketRepository.createQueryBuilder('ticket');

    // Add companyId filter if provided (except company 101 which sees all)
    if (companyId && Number(companyId) !== 101) {
      qb.andWhere('ticket.company_id = :companyId', { companyId });
    }

    if (id) {
      const idToFetch = Array.isArray(id) ? id[0] : id;
      const user_info = await this.userRepository.findOne({ where: { id: idToFetch } });

      if (user_info?.role && user_info.role !== 'admin' && user_info.role !== 'sub admin') {
        if (user_info.role === 'sales') {
          // For sales users, join with application and filter by applied_by
          qb.leftJoinAndSelect('ticket.application', 'application');
          if (Array.isArray(id)) {
            qb.andWhere('application.applied_by IN (:...userIds)', { userIds: id });
          } else {
            qb.andWhere('application.applied_by = :userId', { userId: id });
          }
        } else if (user_info.role === 'operations') {
          // For operations users, scope strictly to tickets assigned to them (matches /ticket)
          if (Array.isArray(id)) {
            qb.andWhere('ticket.user_id IN (:...userIds)', { userIds: id });
          } else {
            qb.andWhere('ticket.user_id = :userId', { userId: id });
          }
        } else {
          qb.leftJoinAndSelect('users', 'user', 'user.id = ticket.user_id')
            .andWhere('user.role = :role', { role: user_info.role });
        }
      }
    }

    // Date filters (priority: exact date > month > year, matching dashboard dropdowns)
    if (date) {
      const startOfDay = `${date} 00:00:00`;
      const endOfDay = `${date} 23:59:59`;
      this.applyDashboardDateRange(qb, status, startOfDay, endOfDay);
    } else if (month) {
      // Use the same reliable month calculation as getTotalTicketsByMonth
      const monthNames = ["January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December"];
      const monthIndex = monthNames.indexOf(month);
      if (monthIndex === -1) {
        throw new Error('Invalid month name');
      }

      const currentYear = year ? Number(year) : new Date().getFullYear();
      const monthStr = String(monthIndex + 1).padStart(2, '0');
      const startOfMonth = `${currentYear}-${monthStr}-01 00:00:00`;
      const lastDay = new Date(currentYear, monthIndex + 1, 0).getDate();
      const endOfMonth = `${currentYear}-${monthStr}-${String(lastDay).padStart(2, '0')} 23:59:59`;
      this.applyDashboardDateRange(qb, status, startOfMonth, endOfMonth);
    } else if (year) {
      const startOfYear = `${year}-01-01 00:00:00`;
      const endOfYear = `${year}-12-31 23:59:59`;
      this.applyDashboardDateRange(qb, status, startOfYear, endOfYear);
    }

    if (status) {
      if (status === 'forwarded' && id) {
        // Use query builder for OR condition
        const fqb = this.ticketRepository
          .createQueryBuilder('ticket')
          .where('ticket.status = :status', { status })
          .andWhere('ticket.forwarded_to IS NOT NULL')
          .andWhere(companyId && Number(companyId) !== 101 ? 'ticket.company_id = :companyId' : '1=1', companyId && Number(companyId) !== 101 ? { companyId } : {});

        if (Array.isArray(id)) {
          fqb.andWhere('ticket.user_id IN (:...ids)', { ids: id });
        } else {
          fqb.andWhere('ticket.user_id = :id', { id });
        }

        return fqb.getCount();
      } else {
        qb.andWhere('ticket.status = :status', { status: status });
      }
    }

    // Handling "disbursed", "approved", and "abnd" status to calculate total amount
    if (status === 'disbursed' || status === 'approved' || status === 'abnd') {
      // Make sure application is joined for amount calculation
      if (!qb.expressionMap.joinAttributes.find(join => join.alias.name === 'application')) {
        qb.leftJoinAndSelect('ticket.application', 'application');
      }

      if (status === 'disbursed') {
        const raw = await qb
          .select('COUNT(DISTINCT ticket.id)', 'count')
          .addSelect(
            'COALESCE(SUM(COALESCE(NULLIF(ticket.gross_disbursed_amount, 0), ticket.disbursed_amount, 0)), 0)',
            'totalGross',
          )
          .addSelect(
            'COALESCE(SUM(COALESCE(NULLIF(ticket.net_disbursed_amount, 0), ticket.disbursed_amount, 0)), 0)',
            'totalNet',
          )
          .getRawOne();

        const totalGross = parseFloat(String(raw?.totalGross || '0'));
        const totalNet = parseFloat(String(raw?.totalNet || '0'));

        return {
          count: Number(raw?.count || 0),
          amount: totalGross,
          grossAmount: totalGross,
          netAmount: totalNet,
        };
      } else if (status === 'abnd') {
        const raw = await qb
          .select('COUNT(DISTINCT ticket.id)', 'count')
          .addSelect(
            'COALESCE(SUM(COALESCE(ticket.abnd_amount, ticket.approved_amount, 0)), 0)',
            'totalAbnd',
          )
          .getRawOne();

        return {
          count: Number(raw?.count || 0),
          amount: parseFloat(String(raw?.totalAbnd || '0')),
        };
      } else if (status === 'approved') {
        const raw = await qb
          .select('COUNT(DISTINCT ticket.id)', 'count')
          .addSelect(
            'COALESCE(SUM(COALESCE(ticket.approved_amount, 0)), 0)',
            'totalApproved',
          )
          .getRawOne();

        return {
          count: Number(raw?.count || 0),
          amount: parseFloat(String(raw?.totalApproved || '0')),
        };
      }
    }

    // const [ sql, parameters ] = qb.getQueryAndParameters();
    // console.log( "SQL:", sql );
    // console.log( "Parameters:", parameters );

    // Return count based on the conditions
    return qb.getCount();
  }

  async getAggregateTicketCounts(
    id: number | number[] | null = null,
    date: string | null = null,
    month: string | null = null,
    year: string | null = null,
    companyId: number | null = null
  ): Promise<{ [status: string]: number }> {
    const qb = this.ticketRepository.createQueryBuilder('ticket');
    qb.select('ticket.status', 'status');
    qb.addSelect('COUNT(ticket.id)', 'count');

    // Add companyId filter if provided (except company 101)
    if (companyId && Number(companyId) !== 101) {
      qb.andWhere('ticket.company_id = :companyId', { companyId });
    }

    if (id) {
      const idToFetch = Array.isArray(id) ? id[0] : id;
      const user_info = await this.userRepository.findOne({ where: { id: idToFetch } });

      if (user_info?.role && user_info.role !== 'admin' && user_info.role !== 'sub admin') {
        if (user_info.role === 'sales') {
          qb.leftJoin('ticket.application', 'application');
          if (Array.isArray(id)) {
            qb.andWhere('application.applied_by IN (:...userIds)', { userIds: id });
          } else {
            qb.andWhere('application.applied_by = :userId', { userId: id });
          }
        } else if (user_info.role === 'operations') {
          // For operations users, scope strictly to tickets assigned to them (matches /ticket)
          if (Array.isArray(id)) {
            qb.andWhere('ticket.user_id IN (:...userIds)', { userIds: id });
          } else {
            qb.andWhere('ticket.user_id = :userId', { userId: id });
          }
        } else {
          qb.leftJoin('users', 'user', 'user.id = ticket.user_id')
            .andWhere('user.role = :role', { role: user_info.role });
        }
      }
    }

    // Date filters (priority: exact date > month > year, matching findTicketsCount)
    if (date) {
      const startOfDay = `${date} 00:00:00`;
      const endOfDay = `${date} 23:59:59`;
      this.applyDashboardDateRange(qb, null, startOfDay, endOfDay);
    } else if (month) {
      const monthNames = ["January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December"];
      const monthIndex = monthNames.indexOf(month);
      if (monthIndex === -1) throw new Error('Invalid month name');

      const currentYear = year ? Number(year) : new Date().getFullYear();
      const monthStr = String(monthIndex + 1).padStart(2, '0');
      const startOfMonth = `${currentYear}-${monthStr}-01 00:00:00`;
      const lastDay = new Date(currentYear, monthIndex + 1, 0).getDate();
      const endOfMonth = `${currentYear}-${monthStr}-${String(lastDay).padStart(2, '0')} 23:59:59`;
      this.applyDashboardDateRange(qb, null, startOfMonth, endOfMonth);
    } else if (year) {
      const startOfYear = `${year}-01-01 00:00:00`;
      const endOfYear = `${year}-12-31 23:59:59`;
      this.applyDashboardDateRange(qb, null, startOfYear, endOfYear);
    }

    qb.groupBy('ticket.status');
    const rawResults = await qb.getRawMany();

    const counts: { [status: string]: number } = {};
    let total = 0;
    rawResults.forEach(row => {
      const cnt = Number(row.count);
      counts[row.status] = cnt;
      total += cnt;
    });

    counts['total'] = total;

    return counts;
  }
  // Helper function to generate start and end of month dates
  private getMonthDateRange(year: number, month: number) {
    const startOfMonth = new Date(year, month, 1, 0, 0, 0);
    const endOfMonth = new Date(year, month + 1, 0, 23, 59, 59);

    // this.logger.debug(`Date range for month ${month + 1}: ${startOfMonth} to ${endOfMonth}`);
    return { startOfMonth, endOfMonth };
  }

  private async getMonthlyTicketCounts(
    year: number,
    companyId: number | null,
    dateColumn: 'created_at' | 'disbursed_at',
    status?: Status,
  ): Promise<{ month: string; count: number }[]> {
    const col = `ticket.${dateColumn}`;
    const ranges = Array.from({ length: 12 }, (_, month) =>
      this.getMonthDateRange(year, month),
    );
    const params: Record<string, unknown> = {
      startOfYear: ranges[0].startOfMonth,
      endOfYear: ranges[11].endOfMonth,
    };

    const qb = this.ticketRepository
      .createQueryBuilder('ticket')
      .where(`${col} BETWEEN :startOfYear AND :endOfYear`);

    if (status) {
      qb.andWhere('ticket.status = :status');
      params.status = status;
    }

    // Add company filter if companyId is provided (except company 101)
    if (companyId && Number(companyId) !== 101) {
      qb.andWhere('ticket.companyId = :companyId');
      params.companyId = companyId;
    }

    ranges.forEach(({ startOfMonth, endOfMonth }, month) => {
      const sKey = `s${month}`;
      const eKey = `e${month}`;
      params[sKey] = startOfMonth;
      params[eKey] = endOfMonth;
      const expr = `COALESCE(SUM(CASE WHEN ${col} BETWEEN :${sKey} AND :${eKey} THEN 1 ELSE 0 END), 0)`;
      if (month === 0) {
        qb.select(expr, `m${month}`);
      } else {
        qb.addSelect(expr, `m${month}`);
      }
    });

    const raw = await qb.setParameters(params).getRawOne();

    return ranges.map(({ startOfMonth }, month) => ({
      month: startOfMonth.toLocaleString('default', { month: 'long' }),
      count: Number(raw?.[`m${month}`] || 0),
    }));
  }

  async getTotalTicketsByMonth(
    year: number,
    companyId: number = null
  ): Promise<{ month: string; count: number }[]> {
    return this.getMonthlyTicketCounts(year, companyId, 'created_at');
  }

  async getDoneTicketsByMonth(
    year: number,
    companyId: number = null
  ): Promise<{ month: string; count: number }[]> {
    return this.getMonthlyTicketCounts(
      year,
      companyId,
      'disbursed_at',
      Status.DISBURSED,
    );
  }

  /**
   * Returns current-period disbursed ticket counts grouped by agent (ticket.user_id)
   * directly from the tickets table without hydrating ticket relations.
   */
  async getDisbursedCountsByAgent(
    startDate?: string,
    endDate?: string,
    companyId: number | null = null,
  ): Promise<Record<string, number>> {
    let start: string;
    let end: string;

    if (startDate && endDate) {
      start = `${startDate} 00:00:00`;
      end = `${endDate} 23:59:59`;
    } else {
      const now = new Date();
      const year = now.getFullYear();
      const monthStr = String(now.getMonth() + 1).padStart(2, '0');
      const lastDay = new Date(year, now.getMonth() + 1, 0).getDate();
      start = `${year}-${monthStr}-01 00:00:00`;
      end = `${year}-${monthStr}-${String(lastDay).padStart(2, '0')} 23:59:59`;
    }

    const qb = this.ticketRepository
      .createQueryBuilder('ticket')
      .select('ticket.user_id', 'userId')
      .addSelect('COUNT(ticket.id)', 'count')
      .where('ticket.status = :status', { status: Status.DISBURSED })
      .andWhere('ticket.disbursed_at BETWEEN :start AND :end', { start, end });

    if (companyId && Number(companyId) !== 101) {
      qb.andWhere('ticket.company_id = :companyId', { companyId });
    }

    qb.groupBy('ticket.user_id');
    const rawResults = await qb.getRawMany();

    const counts: Record<string, number> = {};
    for (const row of rawResults) {
      if (row.userId !== null && row.userId !== undefined) {
        counts[String(row.userId)] = Number(row.count || 0);
      }
    }
    return counts;
  }
}
