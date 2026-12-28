import { describe, expect, it, jest } from '@jest/globals';
import { BadRequestException, ExecutionContext, NotFoundException, UnauthorizedException, ValidationPipe } from '@nestjs/common';
import { LendGridApplicationsQuery } from './dto/lendgrid-applications.query';
import { LendGridApplicationsService } from './lendgrid-applications.service';
import { LendGridSuperAdminGuard } from './lendgrid-super-admin.guard';

describe('LendGrid applications', () => {
  const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
  const parse = (query: object) => pipe.transform(query, { type: 'query', metatype: LendGridApplicationsQuery });

  it.each([{ page: '0' }, { limit: '999' }, { companyId: 'all' }, { companyId: '-2' },
    { startDate: '2026-02-31' }, { pickup: 'other' }, { source: ' ' }, { source: ['website', 'oms'] },
    { ignoredFilter: '1' }])('rejects invalid filters %p', async value => {
    await expect(parse(value)).rejects.toThrow(BadRequestException);
  });

  it('reads current ticket percentages by ID in one query, preserving zero and missing rates', async () => {
    const query = jest.fn<() => Promise<unknown[]>>().mockResolvedValue([
      { id: 3, fixed_commission_percentage: null },
      { id: 1, fixed_commission_percentage: '1.2575' },
      { id: 2, fixed_commission_percentage: '0.00' },
    ]);
    const service = new LendGridApplicationsService({ query } as any, null);
    expect(await service.ticketCommissions('1,2,3,4,2')).toEqual({ 1: 1.2575, 2: 0, 3: null });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith('SELECT id, fixed_commission_percentage FROM tickets WHERE id IN (?)', [[1, 2, 3, 4]]);
  });

  it.each(['', '0', '1,-2', '3,', '1.2', '2147483648', '1 OR 1', Array(51).fill('1').join(',')])(
    'rejects invalid ticket commission IDs %s before querying', async ids => {
      const service = new LendGridApplicationsService(null, null);
      await expect(service.ticketCommissions(ids)).rejects.toThrow(BadRequestException);
    },
  );

  it('excludes archived-only applications from submitted counts and every filter option', async () => {
    const query = jest.fn<(sql: string) => Promise<unknown[]>>().mockResolvedValue([]);
    const service = new LendGridApplicationsService({ query } as any, null);
    await service.options();
    expect(query).toHaveBeenCalledTimes(6);
    expect(query.mock.calls[5][0]).toContain('LOWER(TRIM(a.source))');
    for (const [sql] of query.mock.calls) {
      expect(sql).toContain('NOT EXISTS (SELECT 1 FROM ticket_archive archived WHERE archived.customer_application_id = a.id)');
      expect(sql).toContain('OR EXISTS (SELECT 1 FROM tickets live WHERE live.customer_application_id = a.id)');
    }
  });

  it('resolves a missing company and direct freelancer in both filters and rows, preserving real submitters', async () => {
    const directory = jest.fn<() => Promise<unknown>>().mockResolvedValue({ data: { data: {
      p294: { companyName: 'sample partner', hasRegisteredBusiness: false },
      p295: { companyName: 'Sample Ltd', hasRegisteredBusiness: true },
    } } });
    const options = jest.fn<() => Promise<unknown[]>>()
      .mockResolvedValueOnce([{ id: 294, name: null, submitted: '3', hasDirect: 1 }]).mockResolvedValue([]);
    const query = jest.fn<(sql: string, args: unknown[]) => Promise<unknown[]>>()
      .mockResolvedValueOnce([{ total: 4 }]).mockResolvedValueOnce([
        { companyId: 294, isDirect: 1, appliedBy: null, appliedByName: null },
        { companyId: 294, isDirect: 0, appliedBy: 45, appliedByName: 'Sales staff' },
        { companyId: 294, isDirect: 0, appliedBy: null, appliedByName: null },
        { companyId: 295, isDirect: 1, appliedBy: null, appliedByName: null },
      ]);
    const service = new LendGridApplicationsService({ query: options, transaction: cb => cb({ query }) } as any,
      { axiosRef: { post: directory } } as any);
    expect((await service.options()).companies[0]).toMatchObject({ name: 'Sample Partner', submitted: 3, directFreelancer: true });
    const { results } = await service.list(await parse({}));
    expect(results[0]).toMatchObject({ companyName: 'Sample Partner', appliedByName: 'Sample Partner', directFreelancer: true });
    expect(results[1].appliedByName).toBe('Sales staff');
    expect(results[2].appliedByName).toBeNull();
    expect(results[3]).toMatchObject({ companyName: 'Sample Ltd', appliedByName: null });
    expect(directory).toHaveBeenCalledTimes(2);
  });

  it('keeps freelancer filters separate from numeric OMS user IDs', async () => {
    const query = jest.fn<(sql: string, args: unknown[]) => Promise<unknown[]>>()
      .mockResolvedValueOnce([{ total: 0 }]).mockResolvedValueOnce([]);
    const service = new LendGridApplicationsService({ transaction: cb => cb({ query }) } as any, null);
    await service.list(await parse({ appliedByPartnerId: '294' }));
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('a.company_id = ?');
    expect(sql).toContain('COALESCE(a.applied_by, 0) = 0');
    expect(sql).toContain('a.aggregator_member_id');
    expect(params).toEqual([294]);
  });

  it('filters by both current statuses and ticket number before paging', async () => {
    const query = jest.fn<(sql: string, args: unknown[]) => Promise<unknown[]>>()
      .mockResolvedValueOnce([{ total: 0 }]).mockResolvedValueOnce([]);
    const service = new LendGridApplicationsService({ transaction: cb => cb({ query }) } as any, null);
    await service.list(await parse({ loanStatus: 'submitted', fileStatus: 'operations', search: 'F2FIN-8409' }));
    const [[sql, args], [pageSql, pageArgs]] = query.mock.calls;
    expect(sql).toContain('ORDER BY l.updated_at DESC, l.id DESC LIMIT 1');
    expect(sql).toContain('ORDER BY live.updated_at DESC, live.id DESC LIMIT 1');
    expect(sql).not.toContain('8409');
    expect(args).toEqual(['submitted', 'operations', ...Array(4).fill('%F2FIN-8409%'), 8409, '%F2FIN-8409%']);
    expect(pageArgs).toEqual([...args, 10, 0]);
    expect(pageSql).toContain('ticket.status AS fileStatus');
    expect(pageSql).toContain('ticket.id AS ticketId');
  });

  it('does not return archived or missing ticket data, or look up invalid IDs', async () => {
    const query = jest.fn<() => Promise<unknown[]>>().mockResolvedValue([]);
    const service = new LendGridApplicationsService({ transaction: cb => cb({ query }) } as any, null);
    await expect(service.ticket(-1)).rejects.toThrow(BadRequestException);
    expect(query).not.toHaveBeenCalled();
    await expect(service.ticket(45)).rejects.toThrow(NotFoundException);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('FROM tickets t JOIN customer_application'), [45]);
  });

  it('scopes customer documents, ticket activity and loan tracking to their respective IDs', async () => {
    const query = jest.fn<(sql: string, args: unknown[]) => Promise<unknown[]>>()
      .mockResolvedValueOnce([{ ticketId: 12, customerId: 4, applicationId: 8, companyName: 'Company', fileStatus: 'operations' }])
      .mockResolvedValueOnce([{ id: 1 }]).mockResolvedValueOnce([{ action: 'Created' }])
      .mockResolvedValueOnce([{ comment: 'Note' }]).mockResolvedValueOnce([{ timeSpent: '2h' }])
      .mockResolvedValueOnce([{ id: 5 }]).mockResolvedValueOnce([{ status: 'approved' }, { status: 'submitted' }]);
    const service = new LendGridApplicationsService({ transaction: cb => cb({ query }) } as any, null);
    expect(await service.ticket(12)).toMatchObject({
      ticketId: 12, fileStatus: 'operations', loanStatus: 'approved', documents: [{ id: 1 }],
      history: [{ action: 'Created' }], comments: [{ comment: 'Note' }], workLog: [{ timeSpent: '2h' }], voiceNotes: [{ id: 5 }],
    });
    expect(query.mock.calls.map(([, args]) => args)).toEqual([[12], [8], [12], [12], [12], [12], [8]]);
    expect(query.mock.calls[1][0]).toContain('WHERE customer_application_id = ?');
    expect(query.mock.calls[1][0]).not.toContain('pdf_password');
  });

  it('does not query inverted dates', async () => {
    const service = new LendGridApplicationsService(null, null);
    await expect(service.list(await parse({ startDate: '2026-03-05', endDate: '2026-03-04' }))).rejects.toThrow(BadRequestException);
  });

  it('applies identical bound filters to totals and rows before pagination', async () => {
    const query = jest.fn<(sql: string, args: unknown[]) => Promise<unknown[]>>().mockResolvedValueOnce([{ total: '47' }]).mockResolvedValueOnce([]);
    const service = new LendGridApplicationsService({ transaction: cb => cb({ query }) } as any, null);
    const result = await service.list(await parse({ page: '3', limit: '20', companyId: '101',
      appliedBy: '4', source: ' Website ', loanType: 'home loan', leadType: 'sourcer', pickup: 'unpicked',
      search: "a_%'", startDate: '2026-01-02', endDate: '2026-01-02' }));
    expect(result).toMatchObject({ page: 3, pages: 3, count: 47 });
    const [[countSql, args], [rowSql, rowArgs]] = query.mock.calls;
    expect(countSql).toContain('a.company_id = ?');
    expect(countSql).not.toContain("a_%'");
    expect(countSql).toContain('LOWER(TRIM(a.source)) = ?');
    expect(args).toEqual([101, 4, 'website', 'home loan', 'sourcer', 0, '2026-01-02', '2026-01-02', ...Array(5).fill("%a!_!%'%")]);
    expect(rowSql).toContain(countSql.split('AS total ')[1]);
    expect(rowSql).toContain('ORDER BY a.application_date DESC, a.id DESC LIMIT ? OFFSET ?');
    expect(rowArgs).toEqual([...args, 20, 40]);
  });

  it('includes all dates and both pickup states by default', async () => {
    const query = jest.fn<(sql: string, args: unknown[]) => Promise<unknown[]>>().mockResolvedValueOnce([{ total: 0 }]).mockResolvedValueOnce([]);
    const service = new LendGridApplicationsService({ transaction: cb => cb({ query }) } as any, null);
    await service.list(await parse({}));
    const sql = query.mock.calls[0][0];
    expect(sql).not.toMatch(/a\.is_picked|a\.application_date|a\.source/);
    expect(sql).toContain('NOT EXISTS (SELECT 1 FROM ticket_archive archived WHERE archived.customer_application_id = a.id)');
    expect(sql).toContain('OR EXISTS (SELECT 1 FROM tickets live WHERE live.customer_application_id = a.id)');
    expect(query.mock.calls[1][0]).toContain(sql.split('AS total ')[1]);
    expect(query.mock.calls[1][1]).toEqual([10, 0]);
  });
});

describe('LendGrid application permissions', () => {
  const ctx = (authorization?: string) => ({
    switchToHttp: () => ({ getRequest: () => ({ headers: { authorization } }) }),
  }) as ExecutionContext;

  it('rejects missing or revoked sessions', async () => {
    const post = jest.fn<() => Promise<unknown>>().mockResolvedValue({ data: { errors: [{}] } });
    const guard = new LendGridSuperAdminGuard({ axiosRef: { post } } as any);
    await expect(guard.canActivate(ctx())).rejects.toThrow(UnauthorizedException);
    expect(post).not.toHaveBeenCalled();
    await expect(guard.canActivate(ctx('Bearer example'))).rejects.toThrow(UnauthorizedException);
  });

  it.each([
    ['AGGREGATOR_ADMIN', 'ACTIVE', false], ['SUPER_ADMIN', 'INACTIVE', false], ['SUPER_ADMIN', 'ACTIVE', true],
  ])('checks %s with %s status', async (role, status, allowed) => {
    const post = jest.fn<() => Promise<unknown>>().mockResolvedValue({ data: { data: { profile: { role, status } } } });
    const guard = new LendGridSuperAdminGuard({ axiosRef: { post } } as any);
    await expect(guard.canActivate(ctx('Bearer example'))).resolves.toBe(allowed);
  });
});
