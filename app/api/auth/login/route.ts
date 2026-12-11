import { NextRequest } from 'next/server';
import { handleOwnerLogin } from '@/lib/server/owner-login';

export async function POST(req: NextRequest) {
  return handleOwnerLogin(req);
}
