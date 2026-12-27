// Exact slot-zero allocation and SOLC decimal precision in two synthetic banks.
include!("runtime.rs");

#[test]
fn solc_genesis_inventory_and_two_way_claim(){
    let payer=Keypair::new();let members=std::array::from_fn(|_|Keypair::new());let q=[&members[0],&members[1],&members[2]];
    let op=Pubkey::new_unique();let np=Pubkey::new_unique();let mint=Pubkey::new_unique();
    let mut origin=side(ESCROW,op,np,mint,&payer,&members);let mut native=side(NATIVE,np,op,mint,&payer,&members);
    for s in [&mut origin,&mut native]{s.config.transfer_limit=1_000_000_000_000;s.config.daily_limit=10_000_000_000_000;}
    let mut bytes=origin.svm.get_account(&mint).unwrap().data;
    bytes[36..44].copy_from_slice(&968812055402055u64.to_le_bytes());
    bytes.resize(166,0);bytes[165]=1;
    bytes.extend_from_slice(&[18,0,64,0]);bytes.extend_from_slice(&[0;32]);bytes.extend_from_slice(mint.as_ref());
    bytes.extend_from_slice(&[19,0,178,0]);bytes.extend_from_slice(&[0;32]);bytes.extend_from_slice(mint.as_ref());
    for value in [b"Solana Classic".as_slice(),b"SOLC".as_slice(),&[97;80]]{bytes.extend_from_slice(&(value.len() as u32).to_le_bytes());bytes.extend_from_slice(value);}
    bytes.extend_from_slice(&[0;4]);assert_eq!(bytes.len(),416);
    account(&mut origin.svm,mint,spl_token_2022::ID,bytes,false);
    let reserve=968812024518019067u64;
    let native_vault=native.vault;account(&mut native.svm,native_vault,system_program::ID,vec![],false);
    let mut vault=native.svm.get_account(&native.vault).unwrap();vault.lamports=reserve;
    native.svm.set_account(native.vault,vault).unwrap();
    initialize(&mut origin,&payer);initialize(&mut native,&payer);
    let user=Keypair::new();let source=Pubkey::new_unique();
    origin.svm.airdrop(&user.pubkey(),100_000_000).unwrap();set_token(&mut origin,source,user.pubkey(),32_000_000);
    assert!(unpause(&mut origin,&payer,&q));
    let event=deposit(&mut origin,&user,native_vault,31_000_000,1,Some(source)).unwrap();
    let witness=BootstrapWitness{audit_digest:[42;32],origin_supply:968812055402055,total_native:968812055402055000,outside_native:30884035933,reserve_native:reserve};
    assert!(bootstrap(&mut native,&payer,event,witness,&q));assert!(unpause(&mut native,&payer,&q));
    let lock=deposit(&mut origin,&user,user.pubkey(),1_000_000,2,Some(source)).unwrap();
    assert!(claim(&mut native,&payer,lock,&q,None));
    assert_eq!(native.svm.get_balance(&user.pubkey()),Some(1_000_000_000));
    native.svm.airdrop(&user.pubkey(),10_000_000).unwrap();
    let ret=deposit(&mut native,&user,user.pubkey(),1_000_000,3,None).unwrap();
    assert!(claim(&mut origin,&payer,ret,&q,Some(source)));
    assert_eq!(token_balance(&origin,source),1_000_000);
    assert_eq!(token_balance(&origin,origin.escrow),31_000_000);
    assert_eq!(native.svm.get_balance(&native.vault),Some(reserve));
}
