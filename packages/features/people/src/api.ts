import { SupabaseApi, SupabaseError, type SupabaseSession } from '@nm/core/app';

/** The people feature's anonymous account on our Supabase project (see SupabaseApi). */
export type Session = SupabaseSession;
export { SupabaseError as PeopleError };

export class PeopleApi extends SupabaseApi {
  constructor(url: string, key: string) {
    super(url, key, 'people:session');
  }
}
