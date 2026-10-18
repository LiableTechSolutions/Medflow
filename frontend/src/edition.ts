/**
 * Which product this build is. "client" = the installed copy for one hospital (npm run build:client): no product
 * website, signup or vendor console, and a license key is required. Anything else = the cloud product.
 */
export const CLIENT = import.meta.env.VITE_EDITION === 'client'
