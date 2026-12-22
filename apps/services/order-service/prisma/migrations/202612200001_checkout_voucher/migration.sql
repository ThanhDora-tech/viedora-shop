-- Old orders remain unknown. Their individual discount cannot prove membership.
ALTER TABLE "Order" ADD COLUMN "hasCheckoutVoucher" BOOLEAN;
