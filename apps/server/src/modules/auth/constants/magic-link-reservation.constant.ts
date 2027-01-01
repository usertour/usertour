// Check the job first. An uncertain replay must stay uncertain even during the
// address cooldown. Reserve both keys together so a busy address never consumes a job.
export const RESERVE_MAGIC_LINK = `
  local job = redis.call('GET', KEYS[1])
  if job then return job end
  local address = redis.call('GET', KEYS[2])
  if address == 'cooldown' then return 'cooldown' end
  if address then return 'busy' end
  redis.call('SET', KEYS[1], 'pending', 'EX', ARGV[1])
  redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[3])
  return 'reserved'
`;

// A slow submission may outlive its reservation. Never replace a newer owner's marker.
export const CONFIRM_MAGIC_LINK_COOLDOWN = `
  local owner = redis.call('GET', KEYS[1])
  if not owner or owner == ARGV[1] then
    return redis.call('SET', KEYS[1], 'cooldown', 'EX', ARGV[2])
  end
`;
