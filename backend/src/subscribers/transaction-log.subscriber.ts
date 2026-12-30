import {
    EventSubscriber,
    type EntitySubscriberInterface,
    type TransactionRollbackEvent,
} from "typeorm";

import { getRequestLogger } from "../utils/request-context";

@EventSubscriber()
export class TransactionLogSubscriber
    implements EntitySubscriberInterface
{
    afterTransactionRollback(
        _event: TransactionRollbackEvent,
    ): void {
        try {
            getRequestLogger().warn(
                {
                    event: "db.transaction.rolled_back",
                },
                "Database transaction rolled back",
            );
        } catch {
            // Logging must not change transaction behavior.
        }
    }
}
