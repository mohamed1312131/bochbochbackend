import { NotFoundError } from './errors'

export function assertOwnership(
  resourceUserId: string,
  requestUserId: string,
  resourceName = 'Resource'
): void {
  if (resourceUserId !== requestUserId) {
    throw new NotFoundError(`${resourceName} not found.`)
  }
}