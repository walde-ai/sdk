/**
 * The environment that the code of an agent finds in its container, with the
 * values it has there: the image's own, and the region. The variables of the
 * launch are not here, because the host takes them before it loads the bundle.
 * A test of the API compares it with the image and the launch.
 */
export const AGENT_CONTAINER_ENVIRONMENT = {
  PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
  HOME: '/home/node',
  LANG: 'C.UTF-8',
  AWS_REGION: 'eu-central-1',
  AWS_DEFAULT_REGION: 'eu-central-1',
  AWS_EXECUTION_ENV: 'AWS_ECS_FARGATE',
} as const;
