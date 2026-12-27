
const CCHAT_REPORT_BASE = 5_000_000_000_000;
export const cchatReportId = (lineId: number) => -(CCHAT_REPORT_BASE + lineId);

const COMMUNITY_REPORT_BASE = 6_000_000_000_000;
export const communityReportId = (id: number) => -(COMMUNITY_REPORT_BASE + id);

const CPOST_REPORT_BASE = 7_000_000_000_000;
export const cpostReportId = (postId: number) => -(CPOST_REPORT_BASE + postId);

/* clan ids stay under 1e12 */
const CLAN_REPORT_BASE = 8_000_000_000_000;
export const clanReportId = (id: number) => -(CLAN_REPORT_BASE + id);

/* a map comment (comments.ts), 9e12; map_comments ids stay under 1e12 */
const COMMENT_REPORT_BASE = 9_000_000_000_000;
export const commentReportId = (id: number) => -(COMMENT_REPORT_BASE + id);
