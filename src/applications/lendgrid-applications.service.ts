import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { lendGridGraphqlUrl } from './lendgrid-super-admin.guard';
import { DataSource } from 'typeorm';
import { LendGridApplicationsQuery } from './dto/lendgrid-applications.query';

// OMS archives the ticket but retains its application. A replacement or
// restored live ticket keeps the application visible without duplicating rows.
const visibleInOms = `(
  NOT EXISTS (SELECT 1 FROM ticket_archive archived WHERE archived.customer_application_id = a.id)
  OR EXISTS (SELECT 1 FROM tickets live WHERE live.customer_application_id = a.id)
)`;

const directApplication = `(COALESCE(a.applied_by, 0) = 0 AND NULLIF(TRIM(a.aggregator_member_id), '') IS NULL)`;

const applicationFields = `a.id AS applicationId, a.application_no AS applicationNumber,
          DATE_FORMAT(a.application_date, '%Y-%m-%d') AS applicationDate, a.company_id AS companyId,
          a.applied_by AS appliedBy, ${directApplication} AS isDirect, a.loan_type AS loanType, a.loan_category AS loanCategory,
          a.lead_type AS leadType, a.provider AS applicationProvider, a.source, a.is_picked AS isPicked,
          a.amount AS applicationAmount, a.tenure AS applicationTenure,
          c.id AS customerId, c.name AS customerName, c.contact AS customerContact, c.email AS customerEmail`;
const latestLoan = (id: string) => `(SELECT l.status FROM loan_tracking l WHERE l.customer_application_id = ${id}
  ORDER BY l.updated_at DESC, l.id DESC LIMIT 1)`;
const latestTicket = (id: string) => `(SELECT live.id FROM tickets live WHERE live.customer_application_id = ${id}
  ORDER BY live.updated_at DESC, live.id DESC LIMIT 1)`;

@Injectable()
export class LendGridApplicationsService {
  constructor(private readonly db: DataSource, private readonly http: HttpService) {}

  // Only look up missing company names or potential direct submissions.
  // Aliases keep the profile lookups in one request per batch instead of one per row.
  private async partnerNames(ids: number[]) {
    const unique = [...new Set(ids.map(Number).filter(id => Number.isSafeInteger(id) && id > 0 && id <= 2147483647))];
    const names = new Map<number, { name: string; freelance: boolean }>();
    for (let i = 0; i < unique.length; i += 30) {
      const batch = unique.slice(i, i + 30);
      const fields = batch.map(id =>
        `p${id}: getAggregatorByCompanyId(companyId: ${id}) { companyName hasRegisteredBusiness }`,
      );
      try {
        const { data } = await this.http.axiosRef.post(lendGridGraphqlUrl(), {
          query: `query ApplicationPartners { ${fields.join(' ')} }`,
        }, { timeout: 5000, maxRedirects: 0 });
        for (const id of batch) {
          const profile = data?.data?.['p' + id];
          const name = profile?.companyName?.trim();
          if (!name) continue;
          const freelance = profile.hasRegisteredBusiness === false;
          names.set(id, {
            name: freelance ? name.replace(/(^|\s)[a-z]/g, (s: string) => s.toUpperCase()) : name,
            freelance,
          });
        }
      } catch {
        // A directory outage should not prevent access to the OMS records.
        break;
      }
    }
    return names;
  }


  async options() {
    // A single grouped lookup supplies both the company filter and each submitted count.
    const [companies, users, loans, leads, statuses, sources] = await Promise.all([
      this.db.query(`SELECT a.company_id AS id, co.name, COUNT(*) AS submitted,
          MAX(${directApplication}) AS hasDirect
        FROM customer_application a LEFT JOIN companies co ON co.company_id = a.company_id
        WHERE a.company_id > 0 AND ${visibleInOms} GROUP BY a.company_id, co.name ORDER BY co.name, a.company_id`),
      this.db.query(`SELECT DISTINCT a.applied_by AS id, u.username AS name
        FROM customer_application a LEFT JOIN users u ON u.id = a.applied_by
        WHERE a.applied_by > 0 AND ${visibleInOms} ORDER BY name, id`),
      this.db.query(`SELECT DISTINCT a.loan_type AS value FROM customer_application a WHERE a.loan_type <> '' AND ${visibleInOms} ORDER BY value`),
      this.db.query(`SELECT DISTINCT a.lead_type AS value FROM customer_application a WHERE a.lead_type <> '' AND ${visibleInOms} ORDER BY value`),
      this.db.query(`SELECT DISTINCT 'loan' AS kind, l.status AS value FROM loan_tracking l
        JOIN customer_application a ON a.id = l.customer_application_id WHERE ${visibleInOms} AND l.status <> ''
        UNION SELECT DISTINCT 'file', t.status FROM tickets t WHERE t.status <> '' ORDER BY value`),
      this.db.query(`SELECT DISTINCT LOWER(TRIM(a.source)) AS value FROM customer_application a
        WHERE TRIM(a.source) <> '' AND ${visibleInOms} ORDER BY value`),
    ]);
    const names = await this.partnerNames(companies.filter(c => !c.name?.trim() || Number(c.hasDirect)).map(c => c.id));
    return {
      companies: companies.map(c => {
        const partner = names.get(Number(c.id));
        const name = partner?.freelance ? partner.name : c.name?.trim() || partner?.name || null;
        return {
          id: c.id, name, submitted: Number(c.submitted),
          directFreelancer: !!(partner?.freelance && Number(c.hasDirect)),
        };
      }),
      users,
      sources: sources.map(row => row.value),
      loanTypes: loans.map(row => row.value),
      leadTypes: leads.map(row => row.value),
      loanStatuses: statuses.filter(s => s.kind === 'loan').map(s => s.value),
      fileStatuses: statuses.filter(s => s.kind === 'file').map(s => s.value),
    };
  }

  async list(filters: LendGridApplicationsQuery) {
    const { page, limit, companyId, appliedBy, loanType, leadType, pickup, search, startDate, endDate } = filters;
    if (startDate && endDate && startDate > endDate) throw new BadRequestException('Invalid date range');
    const conditions: string[] = [visibleInOms];
    const params: (string | number)[] = [];
    const add = (sql: string, value: string | number) => {
      conditions.push(sql);
      params.push(value);
    };

    // Absent company means all. Every explicit ID, including 101, is an exact filter.
    if (companyId != null) add('a.company_id = ?', companyId);
    if (appliedBy != null) add('a.applied_by = ?', appliedBy);
    if (filters.appliedByPartnerId != null) {
      add('a.company_id = ?', filters.appliedByPartnerId);
      conditions.push(directApplication);
    }
    if (filters.source) add('LOWER(TRIM(a.source)) = ?', filters.source.trim().toLowerCase());
    if (loanType) add('a.loan_type = ?', loanType);
    if (leadType) add('a.lead_type = ?', leadType);
    if (filters.loanStatus) add(latestLoan('a.id') + ' = ?', filters.loanStatus);
    if (filters.fileStatus) add('(SELECT f.status FROM tickets f WHERE f.id = ' + latestTicket('a.id') + ') = ?', filters.fileStatus);
    if (pickup) add('a.is_picked = ?', pickup === 'picked' ? 1 : 0);
    if (startDate) add('a.application_date >= ?', startDate);
    if (endDate) add('a.application_date < DATE_ADD(?, INTERVAL 1 DAY)', endDate);
    if (search?.trim()) {
      const ticketNumber = /^(?:F2FIN-)?(\d{1,10})$/i.exec(search.trim())?.[1];
      const term = '%' + search.trim().replace(/[!%_]/g, '!$&') + '%';
      conditions.push(`(CAST(a.application_no AS CHAR) LIKE ? ESCAPE '!'
        OR c.name LIKE ? ESCAPE '!' OR c.contact LIKE ? ESCAPE '!' OR c.email LIKE ? ESCAPE '!'
        ${ticketNumber ? 'OR ' + latestTicket('a.id') + ' = ?' : ''}
        OR EXISTS (SELECT 1 FROM customer_info ci WHERE ci.customer_id = a.customer_id AND ci.pan LIKE ? ESCAPE '!'))`);
      params.push(term, term, term, term);
      if (ticketNumber) params.push(Number(ticketNumber));
      params.push(term);
    }

    // Count and paginate applications before joining any one-to-many history.
    const from = `FROM customer_application a LEFT JOIN customer c ON c.id = a.customer_id
      WHERE ${conditions.join(' AND ')}`;
    const result = await this.db.transaction(async manager => {
      const [row] = await manager.query('SELECT COUNT(*) AS total ' + from, params);
      const count = Number(row.total);
      const results = await manager.query(`SELECT p.*, co.name AS companyName, u.username AS appliedByName,
        i.city AS customerLocation, i.state AS customerState, i.employment_type AS customerDesignation,
        ${latestLoan('p.applicationId')} AS loanStatus, ticket.id AS ticketId, ticket.status AS fileStatus
        FROM (SELECT ${applicationFields}
          ${from} ORDER BY a.application_date DESC, a.id DESC LIMIT ? OFFSET ?) p
        LEFT JOIN tickets ticket ON ticket.id = ${latestTicket('p.applicationId')}
        LEFT JOIN companies co ON co.company_id = p.companyId
        LEFT JOIN users u ON u.id = p.appliedBy
        LEFT JOIN customer_info i ON i.id = (SELECT MAX(ci.id) FROM customer_info ci WHERE ci.customer_id = p.customerId)
        ORDER BY p.applicationDate DESC, p.applicationId DESC`, [...params, limit, (page - 1) * limit]);
      return { results, count, pages: Math.ceil(count / limit), page };
    });

    result.results = await this.withPartnerNames(result.results);
    return result;
  }

  private async withPartnerNames(rows: Record<string, any>[]) {
    const names = await this.partnerNames(rows
      .filter(row => !row.companyName?.trim() || Number(row.isDirect))
      .map(row => row.companyId));
    return rows.map(({ isDirect, ...row }) => {
      const partner = names.get(Number(row.companyId));
      const directFreelancer = !!(partner?.freelance && Number(isDirect) && !row.appliedBy && !row.appliedByName);
      return {
        ...row,
        companyName: partner?.freelance ? partner.name : row.companyName?.trim() || partner?.name || null,
        appliedByName: directFreelancer ? partner.name : row.appliedByName,
        directFreelancer,
      };
    });
  }

  // Read the current Admin ticket rates in one batch, independent of past payout calculations.
  async ticketCommissions(ids: string): Promise<Record<number, number | null>> {
    if (typeof ids !== 'string' || !/^[1-9]\d{0,9}(,[1-9]\d{0,9}){0,49}$/.test(ids)) {
      throw new BadRequestException('Expected 1 to 50 comma-separated ticket IDs');
    }
    const ticketIds = [...new Set(ids.split(',').map(Number))];
    if (ticketIds.some(id => id > 2147483647)) throw new BadRequestException('Invalid ticket ID');

    const rows = await this.db.query(
      'SELECT id, fixed_commission_percentage FROM tickets WHERE id IN (?)',
      [ticketIds],
    );
    return Object.fromEntries(rows.map(({ id, fixed_commission_percentage: rate }) =>
      [id, rate == null ? null : Number(rate)],
    ));
  }

  // A ticket must still be live. Resolve document ownership from its application,
  // never from a customer or company ID supplied by the browser.
  async ticket(id: number) {
    if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) throw new BadRequestException('Invalid ticket ID');
    const detail = await this.db.transaction(async manager => {
      const [ticket] = await manager.query(`SELECT ${applicationFields},
        co.name AS companyName, u.username AS appliedByName,
        i.city AS customerLocation, i.state AS customerState, i.employment_type AS customerDesignation,
        i.co_applicant_name AS coName, i.co_applicant_contact AS coContact, i.co_applicant_email AS coEmail,
        i.co_applicant_mother_name AS coMother, i.co_applicant_relation AS coRelation,
        i.co_applicant_employment_type AS coEmployment,
        t.id AS ticketId, t.status AS fileStatus, t.created_at AS createdAt, t.updated_at AS updatedAt,
        t.user_id AS assigneeId, assignee.username AS assignee, t.is_forwarded AS isForwarded,
        recipient.username AS forwardedTo, sender.username AS forwardedBy,
        t.original_estimate AS originalEstimate, t.voice_note_url AS voiceUrl,
        DATE_FORMAT(t.due_date, '%Y-%m-%d') AS dueDate, t.case_type AS caseType,
        DATE_FORMAT(t.approved_at, '%Y-%m-%d') AS approvedAt, t.approved_amount AS approvedAmount,
        DATE_FORMAT(t.disbursed_at, '%Y-%m-%d') AS disbursedAt, t.disbursed_amount AS disbursedAmount,
        t.gross_disbursed_amount AS grossAmount, t.net_disbursed_amount AS netAmount,
        DATE_FORMAT(t.abnd_at, '%Y-%m-%d') AS abndAt, t.abnd_amount AS abndAmount,
        t.cashback_amount AS cashbackAmount, t.fixed_commission_percentage AS commission,
        a.scoped_docs AS scopedDocs,
        (SELECT COALESCE(m2.username, m1.username) FROM teams team
          JOIN users m1 ON m1.id = team.supervisor_id
          LEFT JOIN teams parent ON team.level = 'l1' AND parent.member_id = team.supervisor_id AND parent.level = 'l2'
          LEFT JOIN users m2 ON m2.id = parent.supervisor_id
          WHERE team.member_id = a.applied_by ORDER BY team.level = 'l2' DESC, team.id LIMIT 1) AS manager
        FROM tickets t JOIN customer_application a ON a.id = t.customer_application_id
        LEFT JOIN customer c ON c.id = a.customer_id
        LEFT JOIN companies co ON co.company_id = a.company_id
        LEFT JOIN users u ON u.id = a.applied_by
        LEFT JOIN users assignee ON assignee.id = t.user_id
        LEFT JOIN users recipient ON recipient.id = t.forwarded_to
        LEFT JOIN users sender ON sender.id = t.forwarded_by
        LEFT JOIN customer_info i ON i.id = (SELECT MAX(ci.id) FROM customer_info ci WHERE ci.customer_id = a.customer_id)
        WHERE t.id = ?`, [id]);
      if (!ticket) throw new NotFoundException('Ticket not found or archived');

      // Preserve legacy customer_application_id IS NULL docs for pre-scoping apps (`scoped_docs = 0`);
      // strictly isolate all newly created applications (`scoped_docs = 1`).
      const isLegacyUnscoped = ticket.scopedDocs === 0;
      const documents = isLegacyUnscoped
        ? await manager.query(
            `SELECT id, COALESCE(NULLIF(document_name, ''), type) AS type,
              document_name AS documentName, document_url AS url, created_at AS createdAt,
              customer_application_id AS applicationId FROM customer_document
              WHERE customer_application_id = ? OR (customer_id = ? AND customer_application_id IS NULL)
              ORDER BY created_at DESC, id DESC`,
            [ticket.applicationId, ticket.customerId],
          )
        : await manager.query(
            `SELECT id, COALESCE(NULLIF(document_name, ''), type) AS type,
              document_name AS documentName, document_url AS url, created_at AS createdAt,
              customer_application_id AS applicationId FROM customer_document
              WHERE customer_application_id = ? ORDER BY created_at DESC, id DESC`,
            [ticket.applicationId],
          );
      const history = await manager.query(`SELECT id, action, created_at AS createdAt FROM ticket_history
        WHERE ticket_id = ? ORDER BY created_at DESC, id DESC`, [id]);
      const activity = (table: string, fields: string) => manager.query(`SELECT e.id, e.created_at AS createdAt,
        e.user_id AS userId, u.username AS author, ${fields} FROM ${table} e LEFT JOIN users u ON u.id = e.user_id
        WHERE e.ticket_id = ? ORDER BY e.created_at DESC, e.id DESC`, [id]);
      const comments = await activity('`ticket-activities`', 'e.comment, e.attachment, e.updated_at AS updatedAt');
      const workLog = await activity('ticket_log', 'e.time_spent AS timeSpent, e.work_description AS description');
      const voiceNotes = await activity('ticket_voice_note', 'e.voice_note_url AS url');
      const tracking = await manager.query(`SELECT id, status, updated_at AS createdAt FROM loan_tracking
        WHERE customer_application_id = ? ORDER BY updated_at DESC, id DESC`, [ticket.applicationId]);
      return { ...ticket, loanStatus: tracking[0]?.status ?? null, documents, history, comments, workLog, voiceNotes, tracking };
    });
    return (await this.withPartnerNames([detail]))[0];
  }
}
