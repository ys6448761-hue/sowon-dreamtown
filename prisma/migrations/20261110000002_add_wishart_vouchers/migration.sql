-- PHX-WISHART-014: 별빛항로 주문별 고유 이용권
-- DtWishartOrder (주문 메타데이터) + DtWishartVoucher (1인 1이용권)
-- 기존 dt_stars 데이터 무변경 (voucher 관계는 nullable)

CREATE TABLE "dt_wishart_orders" (
    "id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "hotelCode" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "orderRef" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT NOT NULL,
    CONSTRAINT "dt_wishart_orders_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "dt_wishart_orders_status_idx" ON "dt_wishart_orders"("status");

CREATE TABLE "dt_wishart_vouchers" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'unused',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "starId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "dt_wishart_vouchers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "dt_wishart_vouchers_codeHash_key" ON "dt_wishart_vouchers"("codeHash");
CREATE UNIQUE INDEX "dt_wishart_vouchers_starId_key" ON "dt_wishart_vouchers"("starId");
CREATE INDEX "dt_wishart_vouchers_orderId_idx" ON "dt_wishart_vouchers"("orderId");
CREATE INDEX "dt_wishart_vouchers_status_expiresAt_idx" ON "dt_wishart_vouchers"("status", "expiresAt");

ALTER TABLE "dt_wishart_vouchers"
    ADD CONSTRAINT "dt_wishart_vouchers_orderId_fkey"
    FOREIGN KEY ("orderId") REFERENCES "dt_wishart_orders"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "dt_wishart_vouchers"
    ADD CONSTRAINT "dt_wishart_vouchers_starId_fkey"
    FOREIGN KEY ("starId") REFERENCES "dt_stars"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
